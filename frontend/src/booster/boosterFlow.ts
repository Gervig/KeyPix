/**
 * The pack-opening flow as a small state machine (kept free of React and three.js so it can be unit-tested).
 *
 *   sealed -> ripping -> browsing -> revealed
 *
 * - ripping:   the top tears off and the stacked cards rise out of the pack
 * - browsing:  the stack is shown one card at a time; the "mystery" cards (the rare ones, see boosterMystery.ts) are
 *              face-down until each one has had its own reveal
 * - revealed:  all cards are lined up for inspection; mystery cards that were skipped past are still face-down
 */
export type FlowPhase = "sealed" | "ripping" | "browsing" | "revealed";

export type FlowState = {
  phase: FlowPhase;
  /** Index of the front card of the stack while browsing */
  cursor: number;
  /** Indices of the cards that start face-down and get a reveal (decided when the pack is opened) */
  mystery: number[];
  /** Mystery cards that have been turned face-up */
  revealed: number[];
  /** The mystery card whose reveal animation is playing */
  revealing: number | null;
  /** Increments every time a reveal animation is requested, so the 3D stage knows when to start one */
  revealToken: number;
  focusedIndex: number | null;
};

export type FlowAction =
  | { type: "open"; count: number; mystery?: number[] }
  | { type: "emerged" }
  | { type: "skip" }
  | { type: "next"; count: number }
  | { type: "prev" }
  | { type: "requestReveal"; index: number }
  | { type: "revealComplete" }
  | { type: "focus"; index: number | null; count: number }
  | { type: "reset" };

export const initialFlowState: FlowState = {
  phase: "sealed",
  cursor: 0,
  mystery: [],
  revealed: [],
  revealing: null,
  revealToken: 0,
  focusedIndex: null,
};

/** A mystery card that is still face-down. */
export function isHidden(state: Pick<FlowState, "mystery" | "revealed">, index: number): boolean {
  return state.mystery.includes(index) && !state.revealed.includes(index);
}

/** The first face-down mystery card in pack order, or null when none is left. */
export function firstHidden(state: Pick<FlowState, "mystery" | "revealed">): number | null {
  return state.mystery.find((i) => !state.revealed.includes(i)) ?? null;
}

function startReveal(state: FlowState, index: number, focus: boolean): FlowState {
  return {
    ...state,
    revealing: index,
    revealToken: state.revealToken + 1,
    focusedIndex: focus ? index : state.focusedIndex,
  };
}

export function boosterFlowReducer(state: FlowState, action: FlowAction): FlowState {
  switch (action.type) {
    case "open":
      if (state.phase !== "sealed" || action.count <= 0) return state;
      return { ...initialFlowState, phase: "ripping", mystery: [...(action.mystery ?? [])], revealToken: state.revealToken };

    case "emerged":
      return state.phase === "ripping" ? { ...state, phase: "browsing", cursor: 0 } : state;

    case "skip":
      if ((state.phase !== "ripping" && state.phase !== "browsing") || state.revealing !== null) return state;
      return { ...state, phase: "revealed", focusedIndex: null };

    case "next": {
      if (state.phase !== "browsing" || state.revealing !== null) return state;
      // One step to the right on a face-down card reveals it first.
      if (isHidden(state, state.cursor)) return startReveal(state, state.cursor, false);
      if (state.cursor < action.count - 1) return { ...state, cursor: state.cursor + 1 };
      // Past the last card: line everything up.
      return { ...state, phase: "revealed", focusedIndex: null };
    }

    case "prev":
      if (state.phase !== "browsing" || state.revealing !== null || state.cursor <= 0) return state;
      return { ...state, cursor: state.cursor - 1 };

    case "requestReveal": {
      if (state.revealing !== null || !isHidden(state, action.index)) return state;
      if (state.phase === "revealed") {
        // Inspecting a face-down card flips it: it moves to the inspect position and the reveal plays once.
        return startReveal(state, action.index, true);
      }
      if (state.phase === "browsing" && state.cursor === action.index) return startReveal(state, action.index, false);
      return state;
    }

    case "revealComplete": {
      if (state.revealing === null) return state;
      // While browsing we stay on the revealed card (the user can still go back); stepping on moves along.
      return { ...state, revealing: null, revealed: [...state.revealed, state.revealing] };
    }

    case "focus": {
      if (state.phase !== "revealed" || state.revealing !== null) return state;
      if (action.index !== null && isHidden(state, action.index)) {
        return boosterFlowReducer(state, { type: "requestReveal", index: action.index });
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
      return state.revealing !== null ? null : "skip";
    case "revealed":
      if (state.revealing !== null) return null;
      return firstHidden(state) !== null ? "reveal" : "next";
    default:
      return null;
  }
}
