import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import userEvent from "@testing-library/user-event";
import { MotionGlobalConfig, type HTMLMotionProps } from "framer-motion";

import { SealedPackOpening } from "../SealedPackOpening";
import type { DraftPlayerView } from "../../../adapter/draft-adapter";

vi.mock("../../../hooks/useCardImage", () => ({
  useCardImage: () => ({ src: null, isLoading: false }),
}));

const motionTest = vi.hoisted(() => ({
  reduced: false,
  deferTear: false,
  deferFan: false,
  tears: [] as (() => void)[],
  finishFan: undefined as (() => void) | undefined,
}));

vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>();
  const { forwardRef } = await import("react");
  const Div = forwardRef<HTMLDivElement, HTMLMotionProps<"div"> & { "data-sealed-fan"?: string }>((props, ref) => {
    const deferTear = motionTest.deferTear && "data-sealed-tear-drop" in props;
    const deferFan = motionTest.deferFan && props["data-sealed-fan"] === "";
    if (props.onAnimationComplete && (deferTear || deferFan)) {
      const { onAnimationComplete, ...other } = props;
      const finish = () => onAnimationComplete({});
      if (deferTear) motionTest.tears.push(finish);
      else motionTest.finishFan = finish;
      return <actual.motion.div ref={ref} {...other} />;
    }
    return <actual.motion.div ref={ref} {...props} />;
  });
  return {
    ...actual,
    useReducedMotion: () => motionTest.reduced,
    motion: new Proxy(actual.motion, { get: (motion, key) => key === "div" ? Div : Reflect.get(motion, key) }),
  };
});

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
});

afterEach(() => {
  cleanup();
  MotionGlobalConfig.skipAnimations = false;
  motionTest.reduced = false;
  motionTest.deferTear = false;
  motionTest.deferFan = false;
  motionTest.tears.length = 0;
  motionTest.finishFan = undefined;
});

const VIEW: DraftPlayerView = {
  status: "Deckbuilding",
  kind: "Sealed",
  launch_capability: "None",
  distribution: "AllAtOnce",
  commanders_required: 0,
  current_pack_number: 0,
  pick_number: 0,
  pass_direction: "Left",
  current_pack: null,
  required_pick_count: 0,
  pick_selection_mode: "Direct",
  pool: [
    {
      instance_id: "creature",
      name: "Silvercoat Lion",
      set_code: "m19",
      collector_number: "31",
      rarity: "common",
      colors: ["W"],
      cmc: 2,
      type_line: "Creature — Cat",
    },
    {
      instance_id: "instant",
      name: "Shock",
      set_code: "m19",
      collector_number: "156",
      rarity: "common",
      colors: ["R"],
      cmc: 1,
      type_line: "Instant",
    },
    {
      instance_id: "sorcery",
      name: "Lightning Bolt",
      set_code: "m19",
      collector_number: "157",
      rarity: "common",
      colors: ["R"],
      cmc: 1,
      type_line: "Instant",
    },
  ],
  draft_effects: [],
  pool_groups: {
    color_groups: [],
    type_groups: [
      { kind: "creature", total: 1, cards: [{ card: {
        instance_id: "creature",
        name: "Silvercoat Lion",
        set_code: "m19",
        collector_number: "31",
        rarity: "common",
        colors: ["W"],
        cmc: 2,
        type_line: "Creature — Cat",
      }, count: 1, instance_ids: ["creature"] }] },
      { kind: "instant", total: 2, cards: [
        {
          card: {
            instance_id: "instant",
            name: "Shock",
            set_code: "m19",
            collector_number: "156",
            rarity: "common",
            colors: ["R"],
            cmc: 1,
            type_line: "Instant",
          },
          count: 1,
          instance_ids: ["instant"],
        },
        {
          card: {
            instance_id: "sorcery",
            name: "Lightning Bolt",
            set_code: "m19",
            collector_number: "157",
            rarity: "common",
            colors: ["R"],
            cmc: 1,
            type_line: "Instant",
          },
          count: 1,
          instance_ids: ["sorcery"],
        },
      ] },
    ],
    cmc_groups: [],
    rarity_groups: [],
    type_filter_options: [],
    color_filter_options: [],
    color_counts: { white: 1, blue: 0, black: 0, red: 2, green: 0 },
    workspace_capabilities: {
      rarity_group_order: ["mythic", "rare", "uncommon", "common", "rarity_other"],
    },
    workspace_row_classification: {
      creature_instance_ids: ["creature"],
      noncreature_instance_ids: ["instant", "sorcery"],
    },
  },
  sealed_packs: [],
  seats: [],
  cards_per_pack: 1,
  pack_sizes: [1, 1, 1],
  pack_set_codes: ["TST", "TST", "TST"],
  pack_pick_steps: [1, 1, 1],
  pick_steps_per_pack: 1,
  pack_count: 2,
  min_deck_size: 40,
  addable_cards: ["Plains"],
  timer_remaining_ms: null,
  standings: [],
  current_round: 0,
  next_pairing_round: 1,
  tournament_format: "Swiss",
  pod_policy: "Competitive",
  pairings: [],
  match_config: { match_type: "Bo1" },
};

describe("SealedPackOpening", () => {
  it("reveals each engine-provided pack before showing the type-grouped pool", async () => {
    const onComplete = vi.fn();
    const user = userEvent.setup();
    render(
      <SealedPackOpening
        view={{ ...VIEW, sealed_packs: [[VIEW.pool[0]], [VIEW.pool[1]]] }}
        onComplete={onComplete}
      />,
    );

    expect(screen.getByText("Open 2 packs, one at a time.")).toBeInTheDocument();
    expect(screen.getByText("Pack 1 of 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open pack" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip animation" }));
    expect(await screen.findAllByText("Silvercoat Lion")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Next pack" }));
    expect(await screen.findByText("Pack 2 of 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open pack" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip animation" }));
    expect(await screen.findAllByText("Shock")).toHaveLength(2);

    expect(screen.getByRole("button", { name: "View your pool" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "Your sealed pool" })).toBeInTheDocument();
    expect(screen.getByText("Creature (1)")).toBeInTheDocument();
    expect(screen.getByText("Instant (2)")).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Build deck" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("uses singular copy for one engine-provided pack", () => {
    render(
      <SealedPackOpening
        view={{ ...VIEW, pack_count: 1, sealed_packs: [[VIEW.pool[0]]] }}
        onComplete={vi.fn()}
      />,
    );

    expect(screen.getByText("Open 1 pack.")).toBeInTheDocument();
  });

  it("reveals every remaining pack at once via Open all packs and still reaches the pool review", async () => {
    const onComplete = vi.fn();
    render(
      <SealedPackOpening
        view={{
          ...VIEW,
          pack_count: 3,
          sealed_packs: [[VIEW.pool[0]], [VIEW.pool[1]], [VIEW.pool[2]]],
        }}
        onComplete={onComplete}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open all packs" }));

    expect(await screen.findAllByText("Silvercoat Lion")).toHaveLength(2);
    expect(screen.getAllByText("Shock")).toHaveLength(2);
    expect(screen.getAllByText("Lightning Bolt")).toHaveLength(2);
    expect(screen.getByText("Pack 1 of 3")).toBeInTheDocument();
    expect(screen.getByText("Pack 2 of 3")).toBeInTheDocument();
    expect(screen.getByText("Pack 3 of 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "View your pool" }));
    expect(await screen.findByRole("heading", { name: "Your sealed pool" })).toBeInTheDocument();
    expect(screen.getByText("Creature (1)")).toBeInTheDocument();
    expect(screen.getByText("Instant (2)")).toBeInTheDocument();
    expect(screen.getAllByText("Shock")).toHaveLength(2);
    expect(screen.getAllByText("Lightning Bolt")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Build deck" }));
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("hides Open all packs while the current pack is individually opened, and only opens the remaining packs when used afterward", async () => {
    render(
      <SealedPackOpening
        view={{
          ...VIEW,
          pack_count: 3,
          sealed_packs: [[VIEW.pool[0]], [VIEW.pool[1]], [VIEW.pool[2]]],
        }}
        onComplete={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Open all packs" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open pack" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip animation" }));
    expect(await screen.findAllByText("Silvercoat Lion")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Open all packs" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next pack" }));
    expect(await screen.findByText("Pack 2 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open all packs" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open all packs" }));

    expect(await screen.findAllByText("Shock")).toHaveLength(2);
    expect(screen.getAllByText("Lightning Bolt")).toHaveLength(2);
    expect(screen.queryByText("Silvercoat Lion")).not.toBeInTheDocument();
    expect(screen.getByText("Pack 2 of 3")).toBeInTheDocument();
    expect(screen.getByText("Pack 3 of 3")).toBeInTheDocument();
    expect(screen.queryByText("Pack 1 of 3")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "View your pool" }));
    expect(await screen.findByRole("heading", { name: "Your sealed pool" })).toBeInTheDocument();
    expect(screen.getAllByText("Shock")).toHaveLength(2);
    expect(screen.getAllByText("Lightning Bolt")).toHaveLength(2);
  });

  function renderMultiPack() {
    return render(
      <>
        <button type="button">Outside the board</button>
        <SealedPackOpening
          view={{
            ...VIEW,
            sealed_packs: [VIEW.pool, [VIEW.pool[1]]],
            sealed_pack_rarity_groups: [["common", "uncommon", "rare"], ["uncommon"]],
          }}
          onComplete={vi.fn()}
        />
      </>,
    );
  }

  it("reveals the first face automatically and uses engine groups for progress and glow", async () => {
    const { container } = renderMultiPack();
    const board = screen.getByRole("region", { name: "Pack 1 of 2" });
    fireEvent.click(screen.getByRole("button", { name: "Open pack" }));
    expect(await within(board).findByRole("button", { name: "Silvercoat Lion" })).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Card 1 of 3 · Common");
    expect(screen.queryByText("Shock")).not.toBeInTheDocument();
    expect(container.querySelector("[data-sealed-glow]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next card" }));
    expect(screen.getByRole("button", { name: "Shock" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Card 2 of 3 · Uncommon");
    expect(screen.queryByText("Lightning Bolt")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next card" }));
    expect(screen.getByRole("button", { name: "Lightning Bolt" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Card 3 of 3 · Rare");
    expect(container.querySelector("[data-sealed-glow]")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "See the pack" }));
    expect(screen.getByRole("button", { name: "Next pack" })).toHaveFocus();
    expect(container.querySelectorAll("[data-sealed-grid-face]")).toHaveLength(3);
  });

  it("opens a legacy payload in the supplied order without rarity labels or glow", async () => {
    const cards = [{ ...VIEW.pool[0], rarity: "mythic" }, VIEW.pool[1]];
    const { container } = render(<SealedPackOpening view={{ ...VIEW, sealed_packs: [cards] }} onComplete={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open pack" }));
    expect(await screen.findByRole("button", { name: "Silvercoat Lion" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/^Card 1 of 2$/);
    expect(container.querySelector("[data-sealed-glow]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next card" }));
    expect(screen.getByRole("button", { name: "Shock" })).toBeInTheDocument();
  });

  it("scopes keyboard advance to the board and lets buttons own Enter and Space", async () => {
    const user = userEvent.setup();
    renderMultiPack();
    const board = screen.getByRole("region", { name: "Pack 1 of 2" });
    await user.click(screen.getByRole("button", { name: "Open pack" }));
    await screen.findByRole("button", { name: "Silvercoat Lion" });

    act(() => screen.getByRole("button", { name: "Outside the board" }).focus());
    await user.keyboard("{Enter} {ArrowRight}");
    expect(screen.getByRole("button", { name: "Silvercoat Lion" })).toBeInTheDocument();
    act(() => screen.getByRole("button", { name: "Show all" }).focus());
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Silvercoat Lion" })).toBeInTheDocument();
    act(() => board.focus());
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Shock" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Lightning Bolt" })).toHaveFocus();
    act(() => board.focus());
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Next pack" })).toHaveFocus();
  });

  it("settles the visible flip immediately when Skip is activated with Space", async () => {
    MotionGlobalConfig.skipAnimations = false;
    motionTest.deferTear = true;
    const { container } = renderMultiPack();
    const user = userEvent.setup();
    fireEvent.click(screen.getByRole("button", { name: "Open pack" }));
    act(() => motionTest.tears[0]());
    expect(screen.getByRole("button", { name: "Silvercoat Lion" })).toBeInTheDocument();
    act(() => screen.getByRole("button", { name: "Skip animation" }).focus());
    await user.keyboard(" ");
    expect(container.querySelector("[data-sealed-spotlight]")).toBeNull();
    expect(container.querySelector("[data-sealed-fan]")).toBeNull();
    const faces = container.querySelectorAll<HTMLElement>("[data-sealed-grid-face]");
    expect(faces).toHaveLength(3);
    faces.forEach((face) => expect(face.style.transform).toBe(""));
  });

  it.each(["Skip animation", "Next pack"])("interrupts the fan with %s", async (control) => {
    MotionGlobalConfig.skipAnimations = false;
    motionTest.deferTear = true;
    const { container } = renderMultiPack();
    const user = userEvent.setup();
    fireEvent.click(screen.getByRole("button", { name: "Open pack" }));
    act(() => motionTest.tears[0]());
    act(() => screen.getByRole("button", { name: "Show all" }).focus());
    await user.keyboard("{Enter}");
    expect(container.querySelectorAll("[data-sealed-fan]")).toHaveLength(2);
    expect(screen.getByText("Silvercoat Lion", { selector: "span.text-xs" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show all" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: control }));
    expect(container.querySelector("[data-sealed-fan]")).toBeNull();
    if (control === "Next pack") {
      expect(screen.getByRole("button", { name: "Open pack" })).toHaveFocus();
    } else {
      expect(container.querySelectorAll("[data-sealed-grid-face]")).toHaveLength(3);
    }
  });

  it.each(["Next pack", "View your pool"])("moves keyboard focus from Skip to %s when the fan finishes", async (progression) => {
    motionTest.deferTear = true;
    motionTest.deferFan = true;
    const user = userEvent.setup();
    const packs = progression === "Next pack" ? [VIEW.pool, [VIEW.pool[0]]] : [VIEW.pool];
    const { container } = render(
      <SealedPackOpening view={{ ...VIEW, pack_count: packs.length, sealed_packs: packs }} onComplete={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Open pack" }));
    act(() => motionTest.tears[0]());
    const showAll = screen.getByRole("button", { name: "Show all" });
    act(() => showAll.focus());
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: progression })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Skip animation" })).toHaveFocus();

    act(() => motionTest.finishFan?.());
    expect(screen.queryByRole("button", { name: "Skip animation" })).not.toBeInTheDocument();
    expect(container.querySelectorAll("[data-sealed-grid-face]")).toHaveLength(3);
    expect(screen.getByRole("button", { name: progression })).toHaveFocus();
  });

  it("ignores an interrupted pack's tear completion while the next pack is tearing", () => {
    motionTest.deferTear = true;
    const { container } = renderMultiPack();
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Open pack" }));
    open();
    const previous = motionTest.tears[0];
    fireEvent.click(screen.getByRole("button", { name: "Skip animation" }));
    act(() => previous());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next pack" }));
    open();
    expect(container.querySelector("[data-sealed-tear]")).toBeInTheDocument();
    act(() => previous());
    expect(container.querySelector("[data-sealed-tear]")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "See the pack" })).not.toBeInTheDocument();
    expect(screen.queryByText("Shock")).not.toBeInTheDocument();

    act(() => motionTest.tears.at(-1)?.());
    expect(screen.getByRole("button", { name: "Shock" })).toBeInTheDocument();
  });

  it("settles immediately with reduced motion", () => {
    motionTest.reduced = true;
    const { container } = renderMultiPack();
    fireEvent.click(screen.getByRole("button", { name: "Open pack" }));
    expect(container.querySelector("[data-sealed-tear]")).toBeNull();
    expect(container.querySelector("[data-sealed-spotlight]")).toBeNull();
    expect(container.querySelectorAll("[data-sealed-grid-face]")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Next pack" })).toHaveFocus();
  });

  it("offers Show all during the tear and completes the fan", async () => {
    motionTest.deferTear = true;
    const { container } = renderMultiPack();
    fireEvent.click(screen.getByRole("button", { name: "Open pack" }));
    expect(container.querySelector("[data-sealed-tear]")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(container.querySelector("[data-sealed-tear]")).toBeNull();
    await waitFor(() => expect(container.querySelectorAll("[data-sealed-grid-face]")).toHaveLength(3));
  });
});
