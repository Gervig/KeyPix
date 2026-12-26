/**
 * The pack-opening flow as a small state machine (kept free of React and three.js so it can be unit-tested).
 *
 *   sealed -> ripping -> browsing -> revealed
 *
 * - ripping:   the top tears off and the stacked cards rise out of the pack
 * - browsing:  the stack is shown one card at a time; the last (highest tier) card is face-down until revealed
 * - revealed:  all cards are lined up for inspection; the last one is still face-down if the reveal was skipped
 */
export type FlowPhase = "sealed" | "ripping" | "browsing" | "revealed";

export type FlowState = {
  phase: FlowPhase;
  /** Index of the front card of the stack while browsing */
  cursor: number;
  /** The final card has been turned face-up */
  finalRevealed: boolean;
  /** The final card's reveal animation is playing */
  finalRevealing: boolean;
  /** Increments every time a reveal animation is requested, so the 3D stage knows when to start one */
  revealToken: number;
  focusedIndex: number | null;
};

export type FlowAction =
  | { type: "open"; count: number }
  | { type: "emerged" }
  | { type: "skip" }
  | { type: "next"; count: number }
  | { type: "prev" }
  | { type: "requestReveal"; count: number }
  | { type: "revealComplete" }
  | { type: "focus"; index: number | null; count: number }
  | { type: "reset" };

export const initialFlowState: FlowState = {
  phase: "sealed",
  cursor: 0,
  finalRevealed: false,
  finalRevealing: false,
  revealToken: 0,
  focusedIndex: null,
};

export function boosterFlowReducer(state: FlowState, action: FlowAction): FlowState {
  switch (action.type) {
    case "open":
      if (state.phase !== "sealed" || action.count <= 0) return state;
      return { ...initialFlowState, phase: "ripping", revealToken: state.revealToken };

    case "emerged":
      return state.phase === "ripping" ? { ...state, phase: "browsing", cursor: 0 } : state;

    case "skip":
      if ((state.phase !== "ripping" && state.phase !== "browsing") || state.finalRevealing) return state;
      return { ...state, phase: "revealed", focusedIndex: null };

    case "next": {
      if (state.phase !== "browsing" || state.finalRevealing) return state;
      const last = action.count - 1;
      if (state.cursor < last) return { ...state, cursor: state.cursor + 1 };
      // One more step to the right on the face-down final card reveals it.
      if (!state.finalRevealed) return { ...state, finalRevealing: true, revealToken: state.revealToken + 1 };
      // Already revealed: one more step lines all the cards up.
      return { ...state, phase: "revealed", focusedIndex: null };
    }

    case "prev":
      if (state.phase !== "browsing" || state.finalRevealing || state.cursor <= 0) return state;
      return { ...state, cursor: state.cursor - 1 };

    case "requestReveal": {
      if (state.finalRevealed || state.finalRevealing || action.count <= 0) return state;
      const last = action.count - 1;
      if (state.phase === "revealed") {
        // Inspecting the face-down card flips it: it moves to the inspect position and the reveal plays once.
        return { ...state, finalRevealing: true, revealToken: state.revealToken + 1, focusedIndex: last };
      }
      if (state.phase === "browsing" && state.cursor === last) {
        return { ...state, finalRevealing: true, revealToken: state.revealToken + 1 };
      }
      return state;
    }

    case "revealComplete": {
      if (!state.finalRevealing) return state;
      // While browsing we stay on the revealed card (the user can still go back); stepping on lines everything up.
      return { ...state, finalRevealing: false, finalRevealed: true };
    }

    case "focus": {
      if (state.phase !== "revealed" || state.finalRevealing) return state;
      const last = action.count - 1;
      if (action.index === last && !state.finalRevealed) {
        return boosterFlowReducer(state, { type: "requestReveal", count: action.count });
      }
      return { ...state, focusedIndex: action.index };
    }

    case "reset":
      return { ...initialFlowState, revealToken: state.revealToken };

    default:
      return state;
  }
}

export type SpaceAction = "open" | "skip" | "reveal" | "next" | null;

/** What the Space bar does in a given state. */
export function spaceAction(state: FlowState): SpaceAction {
  switch (state.phase) {
    case "sealed":
      return "open";
    case "ripping":
      return "skip";
    case "browsing":
      return state.finalRevealing ? null : "skip";
    case "revealed":
      if (state.finalRevealing) return null;
      return state.finalRevealed ? "next" : "reveal";
    default:
      return null;
  }
}
