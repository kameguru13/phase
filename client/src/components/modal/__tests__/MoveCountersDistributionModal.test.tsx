import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ViewerInteraction } from "../../../adapter/generated/interaction";
import type { WaitingFor } from "../../../adapter/types.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import {
  counterRemovalInteraction,
  counterRemovalInteractionId,
  declineCounterChoice,
  firstCounterChoice,
  secondCounterChoice,
} from "../../../test/factories/counterRemovalInteractionFixture.ts";
import { gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import { gameStateFactory } from "../../../test/factories/gameStateFactory.ts";
import { setGameStoreForTest } from "../../../test/helpers/gameStoreHelpers.ts";
import { CardChoiceModal } from "../CardChoiceModal.tsx";

const dispatchMock = vi.fn();
const dispatchInteractionMock = vi.fn();

vi.mock("../../../hooks/useGameDispatch.ts", () => ({
  useGameDispatch: () => dispatchMock,
}));
vi.mock("../../../game/dispatch.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../game/dispatch.ts")>(),
  dispatchInteraction: (...args: unknown[]) => dispatchInteractionMock(...args),
}));

function renderRemoval(
  maxTotal?: number,
  viewerInteraction: ViewerInteraction | null = null,
  player = 0,
  optionality?: Extract<WaitingFor, { type: "RemoveCountersChoice" }>["data"]["optionality"],
) {
  const first = gameObjectFactory.creature(2, 2).onBattlefield().withId(7).named("Grizzly Bears").build();
  const second = gameObjectFactory.creature(2, 2).onBattlefield().withId(9).named("Runeclaw Bear").build();
  const gameState = gameStateFactory.withPlayers({ id: 0 }, { id: 1 })
    .withObjects(first, second)
    .removeCounters({
      player,
      available: [
        { object_id: first.id, counters: [["P1P1", 1]] },
        { object_id: second.id, counters: [["P1P1", 2]] },
      ],
      max_total: maxTotal,
      optionality,
    })
    .build();
  setGameStoreForTest({ gameMode: "online", gameState, viewerInteraction });
  render(<CardChoiceModal />);
}

function plusButtons(): HTMLElement[] {
  return screen.getAllByRole("button", { name: "+" });
}

afterEach(() => {
  cleanup();
  useGameStore.setState({ gameState: null, waitingFor: null, viewerInteraction: null });
});

describe("RemoveCountersModal", () => {
  beforeEach(() => {
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
    dispatchMock.mockReset().mockResolvedValue(undefined);
    dispatchInteractionMock.mockReset().mockResolvedValue({ status: "applied" });
  });

  it("does not open the removal dialog for another player's prompt", () => {
    renderRemoval(2, null, 1);

    expect(screen.queryByRole("dialog", { name: "Remove counters" })).not.toBeInTheDocument();
  });

  it("applies the shared max_total across objects", () => {
    renderRemoval(1);

    expect(screen.getByText(/Remaining: 1/)).toBeInTheDocument();
    fireEvent.click(plusButtons()[0]);

    expect(screen.getByText(/Remaining: 0/)).toBeInTheDocument();
    for (const button of plusButtons()) expect(button).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(dispatchMock).toHaveBeenCalledWith({
      type: "ChooseCountersToRemove",
      data: { response: { type: "Remove", rows: [{ object_id: 7, counter_type: "P1P1", count: 1 }] } },
    });
  });

  it("applies each object's uncapped budget and submits both +1/+1 rows", () => {
    renderRemoval();

    expect(screen.getByText("Grizzly Bears")).toBeInTheDocument();
    expect(screen.getByText("Runeclaw Bear")).toBeInTheDocument();
    expect(screen.getAllByText("+1/+1")).toHaveLength(2);
    expect(screen.queryByText(/Remaining:/)).not.toBeInTheDocument();
    fireEvent.click(plusButtons()[0]);
    expect(plusButtons()[0]).toBeDisabled();
    expect(plusButtons()[1]).toBeEnabled();
    fireEvent.click(plusButtons()[1]);
    fireEvent.click(plusButtons()[1]);

    expect(plusButtons()[1]).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(dispatchMock).toHaveBeenCalledWith({
      type: "ChooseCountersToRemove",
      data: {
        response: {
          type: "Remove",
          rows: [
            { object_id: 7, counter_type: "P1P1", count: 1 },
            { object_id: 9, counter_type: "P1P1", count: 2 },
          ],
        },
      },
    });
  });

  it("submits an empty elected removal", () => {
    renderRemoval();

    expect(screen.queryByRole("button", { name: "Decline" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(dispatchMock).toHaveBeenCalledWith({
      type: "ChooseCountersToRemove",
      data: { response: { type: "Remove", rows: [] } },
    });
  });

  it("dispatches Decline for an optional raw removal prompt", () => {
    renderRemoval(undefined, null, 0, "Optional");

    fireEvent.click(plusButtons()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));

    expect(dispatchMock).toHaveBeenCalledExactlyOnceWith({
      type: "ChooseCountersToRemove",
      data: { response: { type: "Decline" } },
    });
    expect(dispatchInteractionMock).not.toHaveBeenCalled();
  });

  it("submits both +1/+1 rows using their distinct interaction choice IDs", () => {
    renderRemoval(2, counterRemovalInteraction());

    expect(screen.queryByRole("button", { name: "Decline" })).not.toBeInTheDocument();
    fireEvent.click(plusButtons()[0]);
    fireEvent.click(plusButtons()[1]);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    expect(dispatchInteractionMock).toHaveBeenCalledWith({
      interactionId: counterRemovalInteractionId,
      response: {
        type: "assignAmounts",
        data: { assignments: [
          { choiceId: firstCounterChoice, amount: 1 },
          { choiceId: secondCounterChoice, amount: 1 },
        ] },
      },
    });
  });

  it("elects zero through the schema even when decline is offered", () => {
    renderRemoval(2, counterRemovalInteraction(true));

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(dispatchInteractionMock).toHaveBeenCalledWith({
      interactionId: counterRemovalInteractionId,
      response: { type: "assignAmounts", data: { assignments: [] } },
    });
  });

  it("submits the provided decline choice even with an amount selected", () => {
    renderRemoval(2, counterRemovalInteraction(true));

    fireEvent.click(plusButtons()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(dispatchInteractionMock).toHaveBeenCalledExactlyOnceWith({
      interactionId: counterRemovalInteractionId,
      response: { type: "choose", data: { choiceId: declineCounterChoice } },
    });
    expect(dispatchMock).not.toHaveBeenCalled();
  });
});
