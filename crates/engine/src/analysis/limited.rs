//! Deck-building classification of removal from the printed ability AST.

use std::collections::HashMap;

use crate::analysis::deck_signals::ability_chain::{collect_scoped_nodes, AbilityScope};
use crate::database::CardDatabase;
use crate::types::ability::{
    extract_target_filter_from_effect, fight_declared_slot_filters, AbilityDefinition, AbilityKind,
    ChosenGroupId, ControllerRef, DamageSource, Effect, FilterProp, PlayerFilter, PtValue,
    QuantityExpr, TapStateChange, TargetFilter, TriggerDefinition, TypeFilter,
};
use crate::types::card::{CardFace, LayoutKind};
use crate::types::statics::StaticMode;
use crate::types::triggers::TriggerMode;
use crate::types::{CoreType, CounterType, Keyword, Zone};

/// Classify a resolved card identity. Use its Oracle ID when available, with a
/// canonical name fallback for cards without an indexed ID. An unresolved
/// identity or an incomplete alternate-face record is unclassified.
pub fn is_limited_removal(
    db: &CardDatabase,
    oracle_id: Option<&str>,
    canonical_name: &str,
) -> Option<bool> {
    let face = oracle_id
        .and_then(|id| db.get_face_by_oracle_id(id))
        .or_else(|| db.get_face_by_name(canonical_name))?;
    let faces = db.faces_of_card(face);
    let layout = face
        .scryfall_oracle_id
        .as_deref()
        .and_then(|id| db.get_layout_kind(id));
    // CR 709.3, 712.11b, 715.3: these alternative faces can be cast.
    match layout {
        Some(LayoutKind::Split | LayoutKind::Modal | LayoutKind::Adventure) => {
            let [front, alternate] = faces.as_slice() else {
                return None;
            };
            Some(face_is_removal(front) || face_is_removal(alternate))
        }
        // CR 712.11: use the front of a transforming card.
        Some(
            LayoutKind::Flip
            | LayoutKind::Transform
            | LayoutKind::Meld
            | LayoutKind::Omen
            | LayoutKind::Prepare,
        ) => {
            let front = faces.first()?;
            db.is_front_face_key(&db.lookup_key(&front.name))
                .then(|| face_is_removal(front))
        }
        None | Some(LayoutKind::Single) => {
            let [only] = faces.as_slice() else {
                return None;
            };
            Some(face_is_removal(only))
        }
    }
}

fn face_is_removal(face: &CardFace) -> bool {
    let permanent = face
        .card_type
        .core_types
        .iter()
        .any(|ty| ty.is_permanent_type());
    let context = Context::new(face);
    face.abilities.iter().any(|root| {
        let eligible = match root.kind {
            AbilityKind::Spell => true,
            AbilityKind::Activated => {
                permanent
                    && root
                        .activation_zone
                        .is_none_or(|zone| zone == Zone::Battlefield)
            }
            AbilityKind::Database | AbilityKind::BeginGame | AbilityKind::Mulligan => false,
        };
        eligible && chain_is_removal(root, context.clone())
    }) || face.triggers.iter().any(|trigger| {
        let event_source = if enters_battlefield(trigger) {
            trigger.valid_card.as_ref()
        } else if trigger.mode == TriggerMode::SpellCast
            && trigger.valid_card == Some(TargetFilter::SelfRef)
            && (trigger.trigger_zones.is_empty() || trigger.trigger_zones.contains(&Zone::Stack))
        {
            // CR 601.2a: a cast event names the spell on the stack.
            None
        } else {
            return false;
        };
        trigger.execute.as_deref().is_some_and(|root| {
            chain_is_removal(
                root,
                Context {
                    event_source,
                    ..context.clone()
                },
            )
        })
    }) || aura_is_removal(face, &context)
}

// CR 603.6a: the destination identifies an enters-the-battlefield event.
fn enters_battlefield(trigger: &TriggerDefinition) -> bool {
    matches!(
        trigger.mode,
        TriggerMode::ChangesZone | TriggerMode::ChangesZoneAll
    ) && trigger.zone_change_clauses.is_empty()
        && trigger.destination == Some(Zone::Battlefield)
        && (trigger.trigger_zones.is_empty() || trigger.trigger_zones.contains(&Zone::Battlefield))
}

#[derive(Clone)]
struct Context<'a> {
    face: &'a CardFace,
    event_source: Option<&'a TargetFilter>,
    slots: Vec<Binding<'a>>,
    groups: HashMap<ChosenGroupId, Binding<'a>>,
    reads_group: Option<ChosenGroupId>,
    player_scope: Option<&'a PlayerFilter>,
}

#[derive(Clone, Copy)]
struct Binding<'a> {
    filter: &'a TargetFilter,
    scope: Option<&'a PlayerFilter>,
}

impl<'a> Context<'a> {
    fn new(face: &'a CardFace) -> Self {
        Self {
            face,
            event_source: None,
            slots: Vec::new(),
            groups: HashMap::new(),
            reads_group: None,
            player_scope: None,
        }
    }

    fn parent_target(&self) -> Option<Binding<'a>> {
        if let Some(group) = self.reads_group {
            return self.groups.get(&group).copied();
        }
        self.slots.last().copied()
    }

    fn for_binding(&self, binding: Binding<'a>) -> Self {
        Self {
            player_scope: binding.scope,
            ..Self::new(self.face)
        }
    }
}

fn chain_is_removal<'a>(root: &'a AbilityDefinition, context: Context<'a>) -> bool {
    let mut contexts = HashMap::from([(std::ptr::from_ref(root), context)]);
    for node in collect_scoped_nodes(root, AbilityScope::Potential) {
        let Some(mut context) = contexts.remove(&std::ptr::from_ref(node)) else {
            continue;
        };
        context.reads_group = node.reads_chosen_group;
        context.player_scope = node.player_scope.as_ref().or(context.player_scope);
        if effect_is_removal(&node.effect, &context) {
            return true;
        }
        for alternative in node
            .else_ability
            .iter()
            .map(Box::as_ref)
            .chain(node.mode_abilities.iter())
        {
            contexts.insert(std::ptr::from_ref(alternative), context.clone());
        }
        if let Some(sub) = node.sub_ability.as_deref() {
            // CR 608.2c: a continuation can read targets declared earlier in
            // its own branch. Never carry declarations across alternatives.
            let first = context.slots.len();
            let binding = |filter| Binding {
                filter,
                scope: context.player_scope,
            };
            if let Effect::Fight { subject, target } = &*node.effect {
                context
                    .slots
                    .extend(fight_declared_slot_filters(subject, target).map(binding));
            } else if let Some(target) = extract_target_filter_from_effect(&node.effect) {
                context.slots.push(binding(target));
            }
            if let (Some(group), [target]) = (node.declares_chosen_group, &context.slots[first..]) {
                context.groups.insert(group, *target);
            }
            contexts.insert(std::ptr::from_ref(sub), context);
        }
    }
    false
}

#[derive(Clone, Copy)]
enum Recipient {
    RemovalPermanent,
    Damageable,
    Creature,
    Permanent,
}

fn effect_is_removal(effect: &Effect, context: &Context<'_>) -> bool {
    use Recipient::{Creature, Damageable, Permanent, RemovalPermanent};
    let opposing = |target, kind| admits(target, kind, Some(true), context);
    // CR 701.8, 701.13: destroy or move an opposing permanent off the battlefield.
    if let Effect::Destroy { target, .. }
    | Effect::DestroyAll { target, .. }
    | Effect::PutAtLibraryPosition { target, .. } = effect
    {
        return opposing(target, RemovalPermanent);
    }
    if let Effect::ChangeZone {
        origin,
        destination,
        target,
        ..
    }
    | Effect::ChangeZoneAll {
        origin,
        destination,
        target,
        ..
    } = effect
    {
        let battlefield_origin = origin.map_or_else(
            || {
                let zones = target.extract_zones();
                zones.is_empty() || zones.contains(&Zone::Battlefield)
            },
            |zone| zone == Zone::Battlefield,
        );
        return battlefield_origin
            && matches!(destination, Zone::Exile | Zone::Hand | Zone::Library)
            && opposing(target, RemovalPermanent);
    }
    if let Effect::Bounce {
        target,
        destination,
        ..
    }
    | Effect::BounceAll {
        target,
        destination,
        ..
    } = effect
    {
        return matches!(destination, None | Some(Zone::Hand | Zone::Library))
            && opposing(target, RemovalPermanent);
    }
    // CR 120.1a: ignore the player leg of a damage effect. Battles are outside
    // the Limited classifier's damage-recipient contract.
    if let Effect::DealDamage {
        target,
        amount,
        damage_source,
        ..
    }
    | Effect::DamageAll {
        target,
        amount,
        damage_source,
        ..
    } = effect
    {
        return nonzero(amount)
            && opposing(target, Damageable)
            && match damage_source {
                None => true,
                Some(DamageSource::Target | DamageSource::EachTarget) => {
                    context.slots.first().is_some_and(|bound| {
                        admits(bound.filter, Permanent, None, &context.for_binding(*bound))
                    })
                }
                Some(DamageSource::TriggeringSource) => context
                    .event_source
                    .is_some_and(|filter| admits(filter, Permanent, None, context)),
                Some(DamageSource::EventTarget | DamageSource::Referent { .. }) => false,
            };
    }
    // CR 704.5f: a creature with zero or less toughness goes to the graveyard.
    if let Effect::Pump {
        toughness, target, ..
    }
    | Effect::PumpAll {
        toughness, target, ..
    } = effect
    {
        return negative_toughness(toughness) && opposing(target, Creature);
    }
    // CR 122.1a: -1/-1 counters reduce toughness.
    if let Effect::PutCounter {
        counter_type,
        count,
        target,
    }
    | Effect::PutCounterAll {
        counter_type,
        count,
        target,
    } = effect
    {
        return *counter_type == CounterType::Minus1Minus1
            && nonzero(count)
            && opposing(target, Creature);
    }
    // CR 701.14a: both participants must be creatures.
    if let Effect::Fight { target, subject } = effect {
        if matches!(
            (target, subject),
            (TargetFilter::ParentTarget, TargetFilter::ParentTarget)
        ) {
            // CR 608.2c: "those creatures fight each other" reads the pair of
            // declared fighters, even if the continuation carries one group.
            let [first, second, ..] = context.slots.as_slice() else {
                return false;
            };
            let can_fight = |bound: &Binding<'_>, opponent| {
                admits(
                    bound.filter,
                    Creature,
                    opponent,
                    &context.for_binding(*bound),
                )
            };
            return (can_fight(first, Some(true)) && can_fight(second, None))
                || (can_fight(second, Some(true)) && can_fight(first, None));
        }
        return (opposing(target, Creature) && admits(subject, Creature, None, context))
            || (opposing(subject, Creature) && admits(target, Creature, None, context));
    }
    // CR 701.21a: only the controller of the permanent can sacrifice it.
    if let Effect::Sacrifice { target, .. } = effect {
        let scoped_opponent = scope_match(context.player_scope, true).0;
        let actor_admits_opponent = if let TargetFilter::Typed(typed) = target {
            match typed.controller.as_ref() {
                None | Some(ControllerRef::You | ControllerRef::ScopedPlayer) => scoped_opponent,
                Some(controller) => controller_matches(controller, true, context).0,
            }
        } else {
            scoped_opponent
        };
        return actor_admits_opponent && opposing(target, RemovalPermanent);
    }
    false
}

fn nonzero(amount: &QuantityExpr) -> bool {
    !matches!(amount, QuantityExpr::Fixed { value } if *value <= 0)
}

fn negative_toughness(value: &PtValue) -> bool {
    matches!(value, PtValue::Fixed(amount) if *amount < 0)
        || matches!(value, PtValue::Quantity(QuantityExpr::Fixed { value }) if *value < 0)
        || matches!(value, PtValue::Quantity(QuantityExpr::Multiply { factor, inner })
            if *factor < 0 && matches!(inner.as_ref(), QuantityExpr::Ref { qty }
                if matches!(qty, crate::types::ability::QuantityRef::ObjectCount { .. })))
}

// CR 303.4a, 303.4m: require an Aura that can enchant an opposing creature
// and restrictions attached to that creature.
fn aura_is_removal(face: &CardFace, context: &Context<'_>) -> bool {
    if !face.keywords.iter().any(|keyword| {
        matches!(keyword, Keyword::Enchant(filter) if admits(filter, Recipient::Creature, Some(true), context))
    }) {
        return false;
    }
    let has = |mode| {
        face.static_abilities.iter().any(|ability| {
            ability.mode == mode
                && (ability.active_zones.is_empty()
                    || ability.active_zones.contains(&Zone::Battlefield))
                && ability
                    .affected
                    .as_ref()
                    .is_some_and(|target| attached_creature(target, context))
        })
    };
    has(StaticMode::CantAttackOrBlock)
        || (has(StaticMode::CantAttack) && has(StaticMode::CantBlock))
        || (has(StaticMode::CantUntap) && face.triggers.iter().any(|trigger| {
            enters_battlefield(trigger)
                && trigger.valid_card == Some(TargetFilter::SelfRef)
                && trigger.execute.as_deref().is_some_and(|root| {
                    collect_scoped_nodes(root, AbilityScope::Potential).iter().any(|node| {
                        matches!(&*node.effect, Effect::SetTapState { target, state: TapStateChange::Tap, .. }
                            if attached_creature(target, context))
                    })
                })
        }))
}

fn attached_creature(target: &TargetFilter, context: &Context<'_>) -> bool {
    (matches!(target, TargetFilter::AttachedTo)
        || matches!(target, TargetFilter::Typed(typed) if typed.properties.contains(&FilterProp::EnchantedBy)))
        && admits(target, Recipient::Creature, Some(true), context)
}

// A witness keeps type, controller and owner correlated through AND/OR/NOT.
// Qualifiers outside these axes can be satisfiable either way. A reference
// with no binding supplies neither a positive nor a negative witness.
#[derive(Clone, Copy)]
struct Witness {
    types: u8,
    opponent: bool,
    opponent_owner: bool,
}
const CREATURE: u8 = 1;
const LAND: u8 = 2;
const ARTIFACT: u8 = 4;
const ENCHANTMENT: u8 = 8;
const PLANESWALKER: u8 = 16;
const BATTLE: u8 = 32;

fn admits(
    filter: &TargetFilter,
    recipient: Recipient,
    opponent: Option<bool>,
    context: &Context<'_>,
) -> bool {
    (1..64).any(|types| {
        let creature = types & CREATURE != 0;
        let eligible = match recipient {
            Recipient::RemovalPermanent => types & LAND == 0,
            Recipient::Damageable => types & BATTLE == 0 && (creature || types & PLANESWALKER != 0),
            Recipient::Creature => creature,
            Recipient::Permanent => true,
        };
        eligible
            && [false, true].into_iter().any(|controller| {
                opponent.is_none_or(|opponent| controller == opponent)
                    && [false, true].into_iter().any(|owner| {
                        target_match(
                            filter,
                            Witness {
                                types,
                                opponent: controller,
                                opponent_owner: owner,
                            },
                            context,
                        )
                        .0
                    })
            })
    })
}

type Possibility = (bool, bool);
const UNBOUND: Possibility = (false, false);
const EITHER: Possibility = (true, true);

fn known(value: bool) -> Possibility {
    (value, !value)
}

fn and(left: Possibility, right: Possibility) -> Possibility {
    (left.0 && right.0, left.1 || right.1)
}

fn or(left: Possibility, right: Possibility) -> Possibility {
    (left.0 || right.0, left.1 && right.1)
}

fn not(value: Possibility) -> Possibility {
    (value.1, value.0)
}

fn target_match(filter: &TargetFilter, witness: Witness, context: &Context<'_>) -> Possibility {
    if let TargetFilter::Typed(typed) = filter {
        let controller = typed.controller.as_ref().map_or(known(true), |controller| {
            controller_matches(controller, witness.opponent, context)
        });
        return typed
            .type_filters
            .iter()
            .map(|ty| type_match(ty, witness))
            .chain(
                typed
                    .properties
                    .iter()
                    .map(|property| property_match(property, witness, context)),
            )
            .fold(controller, and);
    }
    if let TargetFilter::And { filters } = filter {
        return filters
            .iter()
            .map(|filter| target_match(filter, witness, context))
            .fold(known(true), and);
    }
    if let TargetFilter::Or { filters } = filter {
        return filters
            .iter()
            .map(|filter| target_match(filter, witness, context))
            .fold(known(false), or);
    }
    if let TargetFilter::Not { filter } = filter {
        return not(target_match(filter, witness, context));
    }
    if matches!(filter, TargetFilter::Any) {
        return known(true);
    }
    if matches!(filter, TargetFilter::SelfRef) {
        let core = &context.face.card_type.core_types;
        let types = [
            (CoreType::Creature, CREATURE),
            (CoreType::Land, LAND),
            (CoreType::Artifact, ARTIFACT),
            (CoreType::Enchantment, ENCHANTMENT),
            (CoreType::Planeswalker, PLANESWALKER),
            (CoreType::Battle, BATTLE),
        ]
        .into_iter()
        .filter(|(ty, _)| core.contains(ty))
        .fold(0, |types, (_, bit)| types | bit);
        return known(!witness.opponent && witness.types == types);
    }
    if matches!(filter, TargetFilter::AttachedTo) {
        let enchant = context.face.keywords.iter().find_map(|keyword| {
            if let Keyword::Enchant(filter) = keyword {
                Some(filter)
            } else {
                None
            }
        });
        if let Some(enchant) = enchant.filter(|filter| !filter.is_context_ref()) {
            return target_match(enchant, witness, context);
        }
        if context
            .face
            .card_type
            .subtypes
            .iter()
            .any(|subtype| subtype.eq_ignore_ascii_case("Equipment"))
        {
            return and(known(witness.types & CREATURE != 0), EITHER);
        }
        return UNBOUND;
    }
    let binding = if matches!(filter, TargetFilter::ParentTarget) {
        context.parent_target()
    } else if let TargetFilter::ParentTargetSlot { index } = filter {
        context.slots.get(*index).copied()
    } else if matches!(filter, TargetFilter::TriggeringSource) {
        context.event_source.map(|filter| Binding {
            filter,
            scope: None,
        })
    } else if matches!(
        filter,
        TargetFilter::None
            | TargetFilter::Player
            | TargetFilter::Opponent
            | TargetFilter::Controller
            | TargetFilter::SourceController
            | TargetFilter::AllPlayers
            | TargetFilter::OriginalController
            | TargetFilter::StackSpell
            | TargetFilter::StackAbility { .. }
            | TargetFilter::PlayerMatching { .. }
    ) {
        return known(false);
    } else {
        None
    };
    binding.map_or(UNBOUND, |bound| {
        target_match(bound.filter, witness, &context.for_binding(bound))
    })
}

fn type_match(filter: &TypeFilter, witness: Witness) -> Possibility {
    match filter {
        TypeFilter::Creature => known(witness.types & CREATURE != 0),
        TypeFilter::Land => known(witness.types & LAND != 0),
        TypeFilter::Artifact => known(witness.types & ARTIFACT != 0),
        TypeFilter::Enchantment => known(witness.types & ENCHANTMENT != 0),
        TypeFilter::Planeswalker => known(witness.types & PLANESWALKER != 0),
        TypeFilter::Battle => known(witness.types & BATTLE != 0),
        TypeFilter::Instant | TypeFilter::Sorcery | TypeFilter::Scheme => known(false),
        TypeFilter::Permanent | TypeFilter::Card | TypeFilter::Any => known(true),
        TypeFilter::Kindred => EITHER,
        TypeFilter::Subtype(subtype) => {
            use crate::types::card_type::{noncreature_subtype_set, SubtypeSet};

            // CR 205.3d: a subtype requires its corresponding type.
            let types = match noncreature_subtype_set(subtype) {
                None | Some(SubtypeSet::Creature) => return EITHER, // includes kindred permanents
                Some(SubtypeSet::Land) => LAND,
                Some(SubtypeSet::Artifact) => ARTIFACT,
                Some(SubtypeSet::Enchantment) => ENCHANTMENT,
                Some(SubtypeSet::Planeswalker) => PLANESWALKER,
                Some(SubtypeSet::Battle) => BATTLE,
                Some(SubtypeSet::Spell) => return known(false),
            };
            and(known(witness.types & types != 0), EITHER)
        }
        TypeFilter::Non(inner) => not(type_match(inner, witness)),
        TypeFilter::AnyOf(filters) => filters
            .iter()
            .map(|filter| type_match(filter, witness))
            .fold(known(false), or),
    }
}

fn property_match(property: &FilterProp, witness: Witness, context: &Context<'_>) -> Possibility {
    if let FilterProp::InZone { zone } = property {
        return known(*zone == Zone::Battlefield);
    }
    if let FilterProp::InAnyZone { zones } = property {
        return known(zones.contains(&Zone::Battlefield));
    }
    if let FilterProp::Owned { controller } = property {
        return controller_matches(controller, witness.opponent_owner, context);
    }
    if let FilterProp::ControllerMatches { player } = property {
        return scope_match(Some(player), witness.opponent);
    }
    if let FilterProp::AnyOf { props } = property {
        return props
            .iter()
            .map(|prop| property_match(prop, witness, context))
            .fold(known(false), or);
    }
    if let FilterProp::Not { prop } = property {
        return not(property_match(prop, witness, context));
    }
    if matches!(property, FilterProp::InTrackedSet { .. }) {
        return UNBOUND;
    }
    EITHER
}

fn scope_match(scope: Option<&PlayerFilter>, opponent: bool) -> Possibility {
    if let Some(PlayerFilter::AnyOf { filters }) = scope {
        return filters
            .iter()
            .map(|filter| scope_match(Some(filter), opponent))
            .fold(known(false), or);
    }
    if matches!(scope, Some(PlayerFilter::All)) {
        return known(true);
    }
    if matches!(scope, Some(PlayerFilter::Opponent)) {
        return known(opponent);
    }
    if matches!(
        scope,
        Some(PlayerFilter::OpponentLostLife | PlayerFilter::OpponentGainedLife)
    ) {
        return and(known(opponent), EITHER);
    }
    if matches!(scope, None | Some(PlayerFilter::Controller)) {
        return known(!opponent);
    }
    UNBOUND
}

fn controller_matches(
    controller: &ControllerRef,
    opponent: bool,
    context: &Context<'_>,
) -> Possibility {
    if matches!(controller, ControllerRef::You | ControllerRef::ScopedPlayer) {
        return scope_match(context.player_scope, opponent);
    }
    if matches!(
        controller,
        ControllerRef::Opponent | ControllerRef::TargetOpponent
    ) {
        return known(opponent);
    }
    if matches!(controller, ControllerRef::TargetPlayer) {
        return EITHER;
    }
    UNBOUND
}
