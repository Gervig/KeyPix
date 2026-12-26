import { describe, expect, it } from "vitest";
import { boosterFlowReducer, initialFlowState, spaceAction, type FlowAction, type FlowState } from "./boosterFlow";

const COUNT = 5;
const LAST = COUNT - 1;

const run = (actions: FlowAction[], from: FlowState = initialFlowState) => actions.reduce(boosterFlowReducer, from);
const opened = () => run([{ type: "open", count: COUNT }]);
const browsing = () => run([{ type: "emerged" }], opened());
const lastCard = () => run(Array.from({ length: LAST }, () => ({ type: "next", count: COUNT }) as FlowAction), browsing());
const skipped = () => run([{ type: "skip" }], browsing());

describe("opening the pack", () => {
  it("starts sealed with nothing revealed", () => {
    expect(initialFlowState).toMatchObject({ phase: "sealed", cursor: 0, finalRevealed: false, finalRevealing: false, focusedIndex: null });
  });

  it("opens a sealed pack, but only one that has cards", () => {
    expect(opened().phase).toBe("ripping");
    expect(boosterFlowReducer(initialFlowState, { type: "open", count: 0 })).toBe(initialFlowState);
    const ripping = opened();
    expect(boosterFlowReducer(ripping, { type: "open", count: COUNT })).toBe(ripping);
  });

  it("starts browsing at the first card once the cards have emerged", () => {
    expect(browsing()).toMatchObject({ phase: "browsing", cursor: 0 });
    expect(boosterFlowReducer(initialFlowState, { type: "emerged" })).toBe(initialFlowState);
  });

  it("ignores a late 'emerged' after the opening was skipped", () => {
    const state = run([{ type: "skip" }], opened());
    expect(state.phase).toBe("revealed");
    expect(boosterFlowReducer(state, { type: "emerged" })).toBe(state);
  });
});

describe("browsing the stack", () => {
  it("steps forwards and backwards, never before the first card", () => {
    let state = browsing();
    state = run([{ type: "prev" }], state);
    expect(state.cursor).toBe(0);
    state = run([{ type: "next", count: COUNT }, { type: "next", count: COUNT }], state);
    expect(state.cursor).toBe(2);
    state = run([{ type: "prev" }], state);
    expect(state.cursor).toBe(1);
  });

  it("only steps while browsing", () => {
    expect(boosterFlowReducer(initialFlowState, { type: "next", count: COUNT })).toBe(initialFlowState);
    const ripping = opened();
    expect(boosterFlowReducer(ripping, { type: "next", count: COUNT })).toBe(ripping);
    expect(boosterFlowReducer(ripping, { type: "prev" })).toBe(ripping);
  });

  it("one more step past the last card reveals it", () => {
    const atLast = lastCard();
    expect(atLast.cursor).toBe(LAST);
    expect(atLast.finalRevealing).toBe(false);
    const revealing = run([{ type: "next", count: COUNT }], atLast);
    expect(revealing).toMatchObject({ phase: "browsing", cursor: LAST, finalRevealing: true, revealToken: atLast.revealToken + 1 });
  });

  it("is locked while the reveal plays", () => {
    const revealing = run([{ type: "next", count: COUNT }], lastCard());
    expect(boosterFlowReducer(revealing, { type: "next", count: COUNT })).toBe(revealing);
    expect(boosterFlowReducer(revealing, { type: "prev" })).toBe(revealing);
    expect(boosterFlowReducer(revealing, { type: "skip" })).toBe(revealing);
    expect(boosterFlowReducer(revealing, { type: "requestReveal", count: COUNT })).toBe(revealing);
  });

  it("clicking the face-down card reveals it, but only once it is the front card", () => {
    const early = browsing();
    expect(boosterFlowReducer(early, { type: "requestReveal", count: COUNT })).toBe(early);
    const revealing = run([{ type: "requestReveal", count: COUNT }], lastCard());
    expect(revealing).toMatchObject({ finalRevealing: true, revealToken: 1 });
  });

  it("stays on the revealed card, where the user can go back, and one more step lines everything up", () => {
    const state = run([{ type: "next", count: COUNT }, { type: "revealComplete" }], lastCard());
    expect(state).toMatchObject({ phase: "browsing", cursor: LAST, finalRevealed: true, finalRevealing: false });
    expect(run([{ type: "prev" }], state).cursor).toBe(LAST - 1);
    expect(run([{ type: "next", count: COUNT }], state)).toMatchObject({ phase: "revealed", finalRevealed: true, focusedIndex: null });
  });

  it("a stray 'revealComplete' does nothing", () => {
    const state = browsing();
    expect(boosterFlowReducer(state, { type: "revealComplete" })).toBe(state);
  });
});

describe("skipping", () => {
  it("jumps from the rip or from browsing to the line-up with the last card still face-down", () => {
    for (const from of [opened(), browsing(), lastCard()]) {
      expect(boosterFlowReducer(from, { type: "skip" })).toMatchObject({
        phase: "revealed",
        finalRevealed: false,
        finalRevealing: false,
        focusedIndex: null,
      });
    }
  });

  it("does nothing when sealed or already lined up", () => {
    expect(boosterFlowReducer(initialFlowState, { type: "skip" })).toBe(initialFlowState);
    const state = skipped();
    expect(boosterFlowReducer(state, { type: "skip" })).toBe(state);
  });
});

describe("the face-down card in the line-up", () => {
  it("inspecting it (focus) turns it into a reveal and keeps it in the inspect position", () => {
    const state = run([{ type: "focus", index: LAST, count: COUNT }], skipped());
    expect(state).toMatchObject({ finalRevealing: true, finalRevealed: false, focusedIndex: LAST, revealToken: 1 });
  });

  it("Space / requestReveal does the same", () => {
    const state = run([{ type: "requestReveal", count: COUNT }], skipped());
    expect(state).toMatchObject({ finalRevealing: true, focusedIndex: LAST, revealToken: 1 });
  });

  it("plays the reveal only once", () => {
    let state = run([{ type: "requestReveal", count: COUNT }, { type: "revealComplete" }], skipped());
    expect(state).toMatchObject({ phase: "revealed", finalRevealed: true, finalRevealing: false, focusedIndex: LAST });
    const token = state.revealToken;
    state = run([{ type: "focus", index: null, count: COUNT }, { type: "focus", index: LAST, count: COUNT }], state);
    expect(state.revealToken).toBe(token);
    expect(state.focusedIndex).toBe(LAST);
    expect(boosterFlowReducer(state, { type: "requestReveal", count: COUNT })).toBe(state);
  });

  it("other cards can be inspected freely, and put back", () => {
    let state = run([{ type: "focus", index: 2, count: COUNT }], skipped());
    expect(state.focusedIndex).toBe(2);
    expect(state.finalRevealing).toBe(false);
    state = run([{ type: "focus", index: 0, count: COUNT }], state);
    expect(state.focusedIndex).toBe(0);
    state = run([{ type: "focus", index: null, count: COUNT }], state);
    expect(state.focusedIndex).toBeNull();
  });

  it("cannot focus anything while the reveal plays or outside the line-up", () => {
    const revealing = run([{ type: "requestReveal", count: COUNT }], skipped());
    expect(boosterFlowReducer(revealing, { type: "focus", index: 1, count: COUNT })).toBe(revealing);
    expect(boosterFlowReducer(browsing(), { type: "focus", index: 1, count: COUNT })).toEqual(browsing());
  });
});

describe("a new pack", () => {
  it("resets to sealed but keeps counting reveal requests", () => {
    const state = run([{ type: "requestReveal", count: COUNT }, { type: "revealComplete" }, { type: "reset" }], skipped());
    expect(state).toMatchObject({ ...initialFlowState, revealToken: 1 });
  });
});

describe("Space", () => {
  it("opens, skips, reveals and starts the next pack depending on where the flow is", () => {
    expect(spaceAction(initialFlowState)).toBe("open");
    expect(spaceAction(opened())).toBe("skip");
    expect(spaceAction(browsing())).toBe("skip");
    expect(spaceAction(skipped())).toBe("reveal");
    const revealedAll = run([{ type: "requestReveal", count: COUNT }, { type: "revealComplete" }], skipped());
    expect(spaceAction(revealedAll)).toBe("next");
  });

  it("does nothing while the reveal plays", () => {
    expect(spaceAction(run([{ type: "next", count: COUNT }], lastCard()))).toBeNull();
    expect(spaceAction(run([{ type: "requestReveal", count: COUNT }], skipped()))).toBeNull();
  });
});

describe("full runs", () => {
  it("browse every card, then reveal the last one", () => {
    const state = run([
      { type: "open", count: COUNT },
      { type: "emerged" },
      ...Array.from({ length: COUNT }, () => ({ type: "next", count: COUNT }) as FlowAction),
      { type: "revealComplete" },
      { type: "next", count: COUNT },
    ]);
    expect(state).toMatchObject({ phase: "revealed", finalRevealed: true, focusedIndex: null });
    expect(state.revealToken).toBe(1);
  });

  it("skip straight to the line-up, then reveal by inspecting the last card", () => {
    const state = run([
      { type: "open", count: COUNT },
      { type: "skip" },
      { type: "focus", index: LAST, count: COUNT },
      { type: "revealComplete" },
    ]);
    expect(state).toMatchObject({ phase: "revealed", finalRevealed: true, finalRevealing: false, focusedIndex: LAST });
    expect(state.revealToken).toBe(1);
  });
});
