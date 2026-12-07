use engine::analysis::deck_signals::ability_chain::{collect_scoped_nodes, AbilityScope};
use engine::analysis::limited::is_limited_removal;
use engine::types::ability::{
    AbilityKind, ControllerRef, DamageSource, Effect, PlayerFilter, PtValue, QuantityExpr,
    TargetFilter, VoteSubject,
};
use engine::types::statics::StaticMode;
use engine::types::{CoreType, CounterType, Zone};

#[test]
fn printed_limited_removal_matrix() {
    let Some(db) = crate::support::shared_card_db() else {
        return;
    };
    let rows = [
        (
            "Baffling End",
            true,
            "When this enchantment enters",
            "battlefield exile",
        ),
        (
            "Oblivion Ring",
            true,
            "exile another target nonland permanent",
            "battlefield exile",
        ),
        (
            "Tormod's Crypt",
            false,
            "target player's graveyard",
            "graveyard exile",
        ),
        ("Unsummon", true, "Return target creature", "bounce"),
        (
            "Whitemane Lion",
            false,
            "return a creature you control",
            "own bounce",
        ),
        (
            "Rabid Bite",
            true,
            "target creature you don't control",
            "bite",
        ),
        ("Flame Rift", false, "to each player", "player damage"),
        ("Lightning Bolt", true, "to any target", "any damage"),
        (
            "Lava Spike",
            true,
            "player or planeswalker",
            "planeswalker damage",
        ),
        (
            "Sheoldred's Edict",
            true,
            "Each opponent sacrifices",
            "opponent edict",
        ),
        (
            "Fleshbag Marauder",
            true,
            "each player sacrifices",
            "all edict",
        ),
        (
            "Diabolic Edict",
            true,
            "Target player sacrifices",
            "target edict",
        ),
        (
            "Renounce",
            false,
            "Sacrifice any number of permanents",
            "own sacrifice",
        ),
        (
            "Pacifism",
            true,
            "can't attack or block",
            "attack and block lock",
        ),
        ("Charmed Sleep", true, "doesn't untap", "sustained tap lock"),
        ("Sleep", false, "next untap step", "temporary tap"),
        ("Frost Breath", false, "next untap step", "temporary tap"),
        ("Mutilate", true, "get -1/-1", "variable toughness"),
        ("Dismember", true, "gets -5/-5", "fixed toughness"),
        (
            "Grim Affliction",
            true,
            "Put a -1/-1 counter",
            "negative counter",
        ),
        ("Prey Upon", true, "fights target creature", "fight"),
        (
            "Duel for Dominance",
            true,
            "chosen creatures fight each other",
            "linked fight",
        ),
        (
            "Cathar Commando",
            true,
            "Destroy target artifact or enchantment",
            "activated destroy",
        ),
        ("Day of Judgment", true, "Destroy all creatures", "sweeper"),
        (
            "Mouth of Ronom",
            true,
            "4 damage to target creature",
            "land damage",
        ),
        ("Stone Rain", false, "Destroy target land", "land destroy"),
        (
            "Chaos Warp",
            true,
            "shuffles it into their library",
            "linked move",
        ),
        ("Council's Judgment", false, "Exile each permanent", "vote"),
        ("Counterspell", false, "Counter target spell", "counter"),
        ("Giant Growth", false, "gets +3/+3", "pump"),
        (
            "Ulamog, the Infinite Gyre",
            true,
            "When you cast this spell, destroy target permanent",
            "cast destroy",
        ),
        (
            "Lethal Vapors",
            true,
            "Whenever a creature enters, destroy it",
            "event destroy",
        ),
        (
            "Body Snatcher",
            false,
            "When this creature enters, exile it",
            "self exile",
        ),
        ("Ensnare", false, "Tap all creatures", "tap only"),
        ("Island", false, "Add {U}", "land"),
        (
            "Swift End",
            true,
            "Destroy target creature or planeswalker",
            "spell destroy",
        ),
    ];
    for (name, expected, oracle_clause, shape) in rows {
        let face = db
            .get_face_by_name(name)
            .unwrap_or_else(|| panic!("missing fixture {name}"));
        assert!(
            face.oracle_text
                .as_deref()
                .unwrap_or_default()
                .contains(oracle_clause),
            "{name}: Oracle clause {oracle_clause}"
        );
        let roots = face.abilities.iter().chain(
            face.triggers
                .iter()
                .filter_map(|trigger| trigger.execute.as_deref()),
        );
        let nodes: Vec<_> = roots
            .flat_map(|root| collect_scoped_nodes(root, AbilityScope::Potential))
            .collect();
        let has = |predicate: fn(&Effect) -> bool| nodes.iter().any(|node| predicate(&node.effect));
        let pinned = match shape {
            "battlefield exile" => face.triggers.iter().any(|t| t.destination == Some(Zone::Battlefield))
                && has(|e| matches!(e, Effect::ChangeZone { origin: None | Some(Zone::Battlefield), destination: Zone::Exile, .. })),
            "graveyard exile" => has(|e| matches!(e, Effect::ChangeZoneAll { origin: Some(Zone::Graveyard), destination: Zone::Exile, .. })),
            "bounce" => has(|e| matches!(e, Effect::Bounce { target: TargetFilter::Typed(t), .. } if t.controller.is_none())),
            "own bounce" => has(|e| matches!(e, Effect::Bounce { target: TargetFilter::Typed(t), .. } if t.controller == Some(ControllerRef::You))),
            "bite" => has(|e| matches!(e, Effect::TargetOnly { target: TargetFilter::Typed(t) } if t.controller == Some(ControllerRef::You)))
                && has(|e| matches!(e, Effect::DealDamage { damage_source: Some(DamageSource::Target), target: TargetFilter::Typed(t), .. } if t.controller == Some(ControllerRef::Opponent))),
            "player damage" => has(|e| matches!(e, Effect::DamageEachPlayer { .. })),
            "any damage" => has(|e| matches!(e, Effect::DealDamage { target: TargetFilter::Any, .. })),
            "planeswalker damage" => has(|e| matches!(e, Effect::DealDamage { target: TargetFilter::Or { filters }, .. } if filters.contains(&TargetFilter::Player) && filters.iter().any(|f| matches!(f, TargetFilter::Typed(t) if t.type_filters.contains(&engine::types::TypeFilter::Planeswalker))))),
            "opponent edict" => nodes.iter().any(|n| matches!(n.player_scope, Some(PlayerFilter::Opponent)) && matches!(&*n.effect, Effect::Sacrifice { target: TargetFilter::Typed(t), .. } if t.controller == Some(ControllerRef::You))),
            "all edict" => nodes.iter().any(|n| matches!(n.player_scope, Some(PlayerFilter::All)) && matches!(&*n.effect, Effect::Sacrifice { .. })),
            "target edict" => has(|e| matches!(e, Effect::Sacrifice { target: TargetFilter::Typed(t), .. } if t.controller == Some(ControllerRef::TargetPlayer))),
            "own sacrifice" => nodes.iter().any(|n| n.player_scope.is_none() && matches!(&*n.effect, Effect::Sacrifice { .. })),
            "attack and block lock" => {
                let mode = |mode| face.static_abilities.iter().any(|s| s.mode == mode);
                mode(StaticMode::CantAttackOrBlock) || (mode(StaticMode::CantAttack) && mode(StaticMode::CantBlock))
            }
            "sustained tap lock" => has(|e| matches!(e, Effect::SetTapState { .. }))
                && face.static_abilities.iter().any(|s| s.mode == StaticMode::CantUntap),
            "temporary tap" => has(|e| matches!(e, Effect::SetTapState { .. }))
                && has(|e| matches!(e, Effect::GenericEffect { .. })),
            "variable toughness" => has(|e| matches!(e, Effect::PumpAll { toughness: PtValue::Quantity(QuantityExpr::Multiply { factor: -1, .. }), .. })),
            "fixed toughness" => has(|e| matches!(e, Effect::Pump { toughness: PtValue::Fixed(-5), .. })),
            "negative counter" => has(|e| matches!(e, Effect::PutCounter { counter_type: CounterType::Minus1Minus1, .. })),
            "fight" => has(|e| matches!(e, Effect::Fight { subject: TargetFilter::Typed(a), target: TargetFilter::Typed(b) } if a.controller == Some(ControllerRef::You) && b.controller == Some(ControllerRef::Opponent))),
            "linked fight" => nodes.iter().filter(|n| matches!(&*n.effect, Effect::TargetOnly { .. })).count() == 2
                && has(|e| matches!(e, Effect::PutCounter { target: TargetFilter::ParentTargetSlot { index: 0 }, .. }))
                && has(|e| matches!(e, Effect::Fight { target: TargetFilter::ParentTarget, subject: TargetFilter::ParentTarget })),
            "activated destroy" => nodes.iter().any(|n| n.kind == AbilityKind::Activated && matches!(&*n.effect, Effect::Destroy { .. })),
            "sweeper" => has(|e| matches!(e, Effect::DestroyAll { .. })),
            "land damage" => face.card_type.core_types.contains(&CoreType::Land)
                && nodes.iter().any(|n| n.kind == AbilityKind::Activated && matches!(&*n.effect, Effect::DealDamage { .. })),
            "land destroy" => has(|e| matches!(e, Effect::Destroy { target: TargetFilter::Typed(t), .. } if t.type_filters == [engine::types::TypeFilter::Land])),
            "linked move" => db.printings_for(name).unwrap().iter().any(|set| set == "CMD")
                && has(|e| matches!(e, Effect::TargetOnly { .. }))
                && has(|e| matches!(e, Effect::ChangeZoneAll { target: TargetFilter::ParentTarget, destination: Zone::Library, .. })),
            "vote" => has(|e| matches!(e, Effect::Vote { subject: VoteSubject::Objects { outcome_template, .. }, .. }
                if matches!(&*outcome_template.effect, Effect::ChangeZone { destination: Zone::Exile, .. }))),
            "counter" => has(|e| matches!(e, Effect::Counter { .. })),
            "pump" => has(|e| matches!(e, Effect::Pump { toughness: PtValue::Fixed(3), .. })),
            "tap only" => has(|e| matches!(e, Effect::SetTapState { .. }))
                && !has(|e| matches!(e, Effect::GenericEffect { .. })),
            "land" => face.card_type.core_types.contains(&CoreType::Land)
                && has(|e| matches!(e, Effect::Mana { .. })),
            "cast destroy" => face.triggers.iter().any(|t| t.mode == engine::types::triggers::TriggerMode::SpellCast
                && t.valid_card == Some(TargetFilter::SelfRef)
                && t.execute.as_deref().is_some_and(|node| matches!(&*node.effect, Effect::Destroy { .. }))),
            "event destroy" => face.triggers.iter().any(|t| t.destination == Some(Zone::Battlefield)
                && t.execute.as_deref().is_some_and(|node| matches!(&*node.effect, Effect::Destroy { target: TargetFilter::TriggeringSource, .. }))),
            "self exile" => face.triggers.iter().any(|t| t.destination == Some(Zone::Battlefield)
                && t.valid_card == Some(TargetFilter::SelfRef)
                && t.execute.as_deref().is_some_and(|node| matches!(&*node.effect, Effect::ChangeZone { target: TargetFilter::TriggeringSource, destination: Zone::Exile, .. }))),
            "spell destroy" => has(|e| matches!(e, Effect::Destroy { .. })),
            other => panic!("unknown AST pin: {other}"),
        };
        assert!(pinned, "{name}: expected parsed {shape}");
        let actual = is_limited_removal(db, face.scryfall_oracle_id.as_deref(), name);
        println!("{name} → {expected} → {actual:?}");
        assert_eq!(actual, Some(expected), "{name}");
    }
}

#[test]
fn limited_removal_identity_includes_only_castable_alternates() {
    let Some(db) = crate::support::shared_card_db() else {
        return;
    };
    for (front, alternate, expected) in [
        ("Murderous Rider", "Swift End", true),
        ("Fire", "Ice", true),
        ("Hagra Mauling", "Hagra Broodpit", true),
        ("Invasion of New Phyrexia", "Teferi Akosa of Zhalfir", false),
    ] {
        let face = db.get_face_by_name(front).expect(front);
        let oracle_id = face.scryfall_oracle_id.as_deref().expect(front);
        assert_eq!(
            db.get_face_by_name(alternate)
                .expect(alternate)
                .scryfall_oracle_id
                .as_deref(),
            Some(oracle_id)
        );
        for (id, name) in [(Some(oracle_id), front), (None, alternate)] {
            let actual = is_limited_removal(db, id, name);
            println!("{name} → {expected} → {actual:?}");
            assert_eq!(actual, Some(expected), "{name}");
        }
    }
    assert_eq!(
        is_limited_removal(db, None, "missing limited fixture"),
        None
    );
}
