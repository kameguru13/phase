import { useLayoutEffect, useRef, useState } from "react";

import { DraftAdapter, type DraftCardInstance, type DraftPoolGroups } from "../../../adapter/draft-adapter";
import type { DraftWorkspaceState, DraftZone } from "./types";
import { normalizeWorkspaceForBoardGeometry, rebuildWorkspaceZone } from "./workspacePlacement";
import {
  resolveBoardOrdering,
  type DraftBoardOrdering,
  type DraftWorkspacePreferences,
  type DraftWorkspaceView,
} from "./workspacePreferences";

export interface WorkspaceOrderingSnapshot {
  pool: readonly DraftCardInstance[];
  groups: DraftPoolGroups;
  workspace: DraftWorkspaceState;
  locked: boolean;
}

interface OrderingInput extends WorkspaceOrderingSnapshot {
  preferences: DraftWorkspacePreferences;
  view: DraftWorkspaceView;
  compactZone: DraftZone;
  available: Readonly<Record<DraftZone, boolean>>;
  draggingFrom?: DraftZone;
  draggingTo?: DraftZone;
  readLatest?(): WorkspaceOrderingSnapshot | undefined;
  onWorkspaceChange(next: DraftWorkspaceState): boolean | void;
  onPreferencesChange(next: DraftWorkspacePreferences): void;
}

function draggingIn(input: OrderingInput, zone: DraftZone) {
  return input.draggingFrom === zone || input.draggingTo === zone;
}

function zoneChanged(before: OrderingInput, after: OrderingInput, zone: DraftZone): boolean {
  const a = before.preferences[zone];
  const b = after.preferences[zone];
  if (zone === "deck" && (
    before.preferences.phoneDeckVisualColumnCaps !== after.preferences.phoneDeckVisualColumnCaps
    || before.preferences.tabletDeckVisualColumnCaps !== after.preferences.tabletDeckVisualColumnCaps
  )) return true;
  if (a.sort !== b.sort || a.order !== b.order || a.separateRemoval !== b.separateRemoval || a.rows !== b.rows || a.columnCount !== b.columnCount
    || before.workspace.recordedSortLayouts?.[zone] !== after.workspace.recordedSortLayouts?.[zone]) return true;
  const left = before.workspace.placements;
  const right = after.workspace.placements;
  return Object.entries(left).some(([id, placement]) => {
    if (placement.zone !== zone) return false;
    const next = right[id];
    return next?.zone !== zone || placement.column !== next.column
      || placement.row !== next.row || placement.order !== next.order;
  }) || Object.entries(right).some(([id, placement]) => placement.zone === zone && left[id]?.zone !== zone);
}

export function usePoolOrdering(input: OrderingInput) {
  const live = useRef(input);
  const mounted = useRef(false);
  const revisions = useRef({ deck: 0, sideboard: 0 });
  const deckColumns = input.preferences.deck.columnCount;
  const sideboardColumns = input.preferences.sideboard.columnCount;
  const [removalLayout, setRemovalLayout] = useState<{
    deckColumns: number;
    sideboardColumns: number;
    columns: Partial<Record<DraftZone, number>>;
  }>(() => ({ deckColumns, sideboardColumns, columns: {} }));
  // A geometry change retires the local header record even if the player
  // returns to the original column count later.
  if (removalLayout.deckColumns !== deckColumns || removalLayout.sideboardColumns !== sideboardColumns) {
    setRemovalLayout({
      deckColumns,
      sideboardColumns,
      columns: {
        deck: removalLayout.deckColumns === deckColumns ? removalLayout.columns.deck : undefined,
        sideboard: removalLayout.sideboardColumns === sideboardColumns ? removalLayout.columns.sideboard : undefined,
      },
    });
  }
  const [compactOrders, setCompactOrders] = useState<Partial<Record<DraftZone, {
    ordering: DraftBoardOrdering;
    ranks: ReadonlyMap<string, number>;
  }>>>({});

  const update = (next: OrderingInput) => {
    for (const zone of ["deck", "sideboard"] as const) {
      if (live.current.pool !== next.pool || live.current.groups !== next.groups
        || live.current.view !== next.view
        || (next.view === "compact" && live.current.compactZone !== next.compactZone)
        || live.current.locked !== next.locked
        || live.current.available[zone] !== next.available[zone]
        || draggingIn(live.current, zone) !== draggingIn(next, zone)
        || zoneChanged(live.current, next, zone)) {
        revisions.current[zone] += 1;
      }
    }
    live.current = next;
  };

  useLayoutEffect(() => {
    mounted.current = true;
    const revision = revisions.current;
    return () => {
      mounted.current = false;
      revision.deck += 1;
      revision.sideboard += 1;
    };
  }, []);

  useLayoutEffect(() => { update(input); });

  async function resortZone(zone: DraftZone, requested: DraftBoardOrdering) {
    const before = live.current;
    if (!before.available[zone] || before.locked || draggingIn(before, zone)) return;
    const revision = ++revisions.current[zone];
    const ordering = resolveBoardOrdering(requested, before.groups.workspace_capabilities.rarity_group_order !== null);
    let ranks: ReadonlyMap<string, number> | undefined;
    try {
      if (ordering.order !== "none") {
        const listing = before.view === "compact" ? before.pool : before.pool.filter(
          (card) => before.workspace.placements[card.instance_id]?.zone === zone,
        );
        const key = ordering.order === "cmc" ? "mana_value" : ordering.order;
        const ids = await new DraftAdapter().orderPoolListing(listing, key);
        const ordered = new Map(ids.map((id, index) => [id, index]));
        if (ordered.size !== listing.length || ids.length !== listing.length
          || listing.some((card) => !ordered.has(card.instance_id))) return;
        ranks = ordered;
      }
    } catch {
      return;
    }

    // Apply to the latest workspace so edits in the other zone survive.
    const current = live.current;
    if (!mounted.current || current.locked || revision !== revisions.current[zone]) return;
    const snapshot = current.readLatest?.();
    if (current.readLatest !== undefined && (
      snapshot === undefined || snapshot.locked || snapshot.pool !== before.pool || snapshot.groups !== before.groups
    )) return;
    const latest = snapshot === undefined ? current : {
      ...current,
      workspace: normalizeWorkspaceForBoardGeometry(snapshot.workspace, snapshot.pool, snapshot.groups, current.preferences),
    };
    if (zoneChanged(before, latest, zone)) return;
    const nextPreferences = { ...latest.preferences, [zone]: { ...latest.preferences[zone], ...ordering } };
    const columnCount = nextPreferences[zone].columnCount;
    const separateRemoval = ordering.separateRemoval && columnCount >= 2
      && latest.pool.some((card) => card.limited_removal != null);
    const nextWorkspace = rebuildWorkspaceZone(
      latest.workspace, zone, latest.pool, latest.groups, nextPreferences[zone], ranks, separateRemoval,
    );
    // The store can reject a layout while an exclusive operation is pending.
    // Publish the corresponding preferences only after the layout is accepted.
    if (latest.onWorkspaceChange(nextWorkspace) === false) return;
    update({ ...latest, workspace: nextWorkspace, preferences: nextPreferences });
    latest.onPreferencesChange(nextPreferences);
    setRemovalLayout((previous) => ({
      ...previous,
      columns: { ...previous.columns, [zone]: separateRemoval ? columnCount - 1 : undefined },
    }));
    setCompactOrders((previous) => ({
      ...previous,
      [zone]: latest.view === "compact" && ranks !== undefined ? { ordering, ranks } : undefined,
    }));
  }

  const compactPreferences = input.preferences[input.compactZone];
  const compactOrder = compactOrders[input.compactZone];
  const compactRanks = compactOrder?.ordering.sort === compactPreferences.sort
    && compactOrder.ordering.order === compactPreferences.order
    && compactOrder.ordering.separateRemoval === compactPreferences.separateRemoval
    ? compactOrder.ranks
    : undefined;
  return {
    resortZone,
    compactRanks,
    removalColumns: removalLayout.columns,
    publishWorkspace(next: DraftWorkspaceState) {
      const latest = live.current;
      if (latest.onWorkspaceChange(next) !== false) update({ ...latest, workspace: next });
    },
    publishPreferences(next: DraftWorkspacePreferences) {
      const latest = live.current;
      update({ ...latest, preferences: next });
      latest.onPreferencesChange(next);
    },
  };
}
