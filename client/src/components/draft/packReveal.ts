type RevealPhase = "closed" | "tearing" | "stepping" | "done";

export interface PackRevealState {
  phase: RevealPhase;
  run: number;
  step: number;
  fanFrom: number | null;
  settle: "animated" | "instant";
}

export const initialPackReveal: PackRevealState = {
  phase: "closed",
  run: 0,
  step: 0,
  fanFrom: null,
  settle: "instant",
};

export type PackRevealAction =
  | { type: "open"; reducedMotion: boolean }
  | { type: "tearDone"; run: number; cardCount: number }
  | { type: "advance"; cardCount: number }
  | { type: "showAll"; cardCount: number }
  | { type: "skip" }
  | { type: "finishFan" }
  | { type: "fanDone"; run: number }
  | { type: "reset" };

function done(
  state: PackRevealState,
  settle: PackRevealState["settle"],
  fanFrom: number | null = null,
): PackRevealState {
  return { ...state, phase: "done", settle, fanFrom };
}

export function packRevealReducer(state: PackRevealState, action: PackRevealAction): PackRevealState {
  switch (action.type) {
    case "reset":
      return { ...initialPackReveal, run: state.run + 1 };
    case "open": {
      if (state.phase !== "closed") return state;
      const next = { ...state, run: state.run + 1 };
      return action.reducedMotion ? done(next, "instant") : { ...next, phase: "tearing" };
    }
    case "tearDone":
      if (state.phase !== "tearing" || state.run !== action.run) return state;
      return action.cardCount === 0 ? done(state, "instant") : { ...state, phase: "stepping" };
    case "advance":
      if (state.phase !== "stepping") return state;
      return state.step + 1 >= action.cardCount
        ? done(state, "animated")
        : { ...state, step: state.step + 1 };
    case "showAll": {
      if (state.phase !== "stepping" && state.phase !== "tearing") return state;
      const next = state.phase === "tearing" ? 0 : state.step + 1;
      return done(state, "animated", next < action.cardCount ? next : null);
    }
    case "skip":
      return state.phase === "done" ? state : done(state, "instant");
    case "fanDone":
      if (state.run !== action.run) return state;
      return state.phase === "done" && state.fanFrom !== null ? done(state, "animated") : state;
    case "finishFan":
      return state.phase === "done" && state.fanFrom !== null ? done(state, "instant") : state;
  }
}
