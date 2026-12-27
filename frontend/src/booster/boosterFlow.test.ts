import { describe, expect, it } from "vitest";
import { boosterFlowReducer, firstHidden, initialFlowState, isHidden, spaceAction, type FlowAction, type FlowState } from "./boosterFlow";

const COUNT = 5;
const LAST = COUNT - 1;

const run = (actions: FlowAction[], from: FlowState = initialFlowState) => actions.reduce(boosterFlowReducer, from);
const next = (): FlowAction => ({ type: "next", count: COUNT });
const nexts = (n: number) => Array.from({ length: n }, next);
const opened = (mystery: number[] = [LAST]) => run([{ type: "open", count: COUNT, mystery }]);
const browsing = (mystery: number[] = [LAST]) => run([{ type: "emerged" }], opened(mystery));
const atCard = (i: number, mystery: number[] = [LAST]) => run(nexts(i), browsing(mystery));
const skipped = (mystery: number[] = [LAST]) => run([{ type: "skip" }], browsing(mystery));

describe("opening the pack", () => {
  it("starts sealed with nothing revealed", () => {
    expect(initialFlowState).toMatchObject({ phase: "sealed", cursor: 0, mystery: [], revealed: [], revealing: null, focusedIndex: null });
  });

  it("opens a sealed pack, but only one that has cards, and remembers which cards are mystery cards", () => {
    expect(opened([3, 4])).toMatchObject({ phase: "ripping", mystery: [3, 4] });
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
    state = run(nexts(2), state);
    expect(state.cursor).toBe(2);
    state = run([{ type: "prev" }], state);
    expect(state.cursor).toBe(1);
  });

  it("only steps while browsing", () => {
    expect(boosterFlowReducer(initialFlowState, next())).toBe(initialFlowState);
    const ripping = opened();
    expect(boosterFlowReducer(ripping, next())).toBe(ripping);
    expect(boosterFlowReducer(ripping, { type: "prev" })).toBe(ripping);
  });

  it("one more step on a face-down card reveals it", () => {
    const atLast = atCard(LAST);
    expect(atLast.cursor).toBe(LAST);
    expect(atLast.revealing).toBeNull();
    const revealing = run([next()], atLast);
    expect(revealing).toMatchObject({ phase: "browsing", cursor: LAST, revealing: LAST, revealToken: atLast.revealToken + 1 });
  });

  it("is locked while the reveal plays", () => {
    const revealing = run([next()], atCard(LAST));
    expect(boosterFlowReducer(revealing, next())).toBe(revealing);
    expect(boosterFlowReducer(revealing, { type: "prev" })).toBe(revealing);
    expect(boosterFlowReducer(revealing, { type: "skip" })).toBe(revealing);
    expect(boosterFlowReducer(revealing, { type: "requestReveal", index: LAST })).toBe(revealing);
  });

  it("clicking the face-down card reveals it, but only once it is the front card", () => {
    const early = browsing();
    expect(boosterFlowReducer(early, { type: "requestReveal", index: LAST })).toBe(early);
    const revealing = run([{ type: "requestReveal", index: LAST }], atCard(LAST));
    expect(revealing).toMatchObject({ revealing: LAST, revealToken: 1 });
  });

  it("stays on the revealed card, where the user can go back, and one more step lines everything up", () => {
    const state = run([next(), { type: "revealComplete" }], atCard(LAST));
    expect(state).toMatchObject({ phase: "browsing", cursor: LAST, revealed: [LAST], revealing: null });
    expect(run([{ type: "prev" }], state).cursor).toBe(LAST - 1);
    expect(run([next()], state)).toMatchObject({ phase: "revealed", focusedIndex: null });
  });

  it("a stray 'revealComplete' does nothing", () => {
    const state = browsing();
    expect(boosterFlowReducer(state, { type: "revealComplete" })).toBe(state);
  });
});

describe("packs without special cards", () => {
  it("never reveals anything: stepping past the last card goes straight to the line-up", () => {
    const state = run(nexts(COUNT), browsing([]));
    expect(state).toMatchObject({ phase: "revealed", revealing: null, revealToken: 0 });
  });

  it("Space in the line-up starts the next pack", () => {
    expect(spaceAction(skipped([]))).toBe("next");
  });
});

describe("several special cards", () => {
  const M = [2, 3, 4];

  it("each one gets its own reveal while browsing", () => {
    let state = atCard(2, M);
    state = run([next(), { type: "revealComplete" }], state);
    expect(state).toMatchObject({ cursor: 2, revealed: [2], revealToken: 1 });
    state = run([next()], state);
    expect(state.cursor).toBe(3);
    state = run([next(), { type: "revealComplete" }, next(), next(), { type: "revealComplete" }], state);
    expect(state).toMatchObject({ cursor: 4, revealed: [2, 3, 4], revealToken: 3 });
    expect(run([next()], state).phase).toBe("revealed");
  });

  it("skipping leaves them all face-down in the line-up, and Space reveals them one by one", () => {
    let state = skipped(M);
    expect(M.every((i) => isHidden(state, i))).toBe(true);
    expect(firstHidden(state)).toBe(2);
    expect(spaceAction(state)).toBe("reveal");
    state = run([{ type: "requestReveal", index: 2 }, { type: "revealComplete" }], state);
    expect(firstHidden(state)).toBe(3);
    expect(state.focusedIndex).toBe(2);
    expect(spaceAction(state)).toBe("reveal");
    state = run([{ type: "requestReveal", index: 3 }, { type: "revealComplete" }, { type: "requestReveal", index: 4 }, { type: "revealComplete" }], state);
    expect(firstHidden(state)).toBeNull();
    expect(spaceAction(state)).toBe("next");
    expect(state.revealToken).toBe(3);
  });

  it("any face-down card can be picked in the line-up, in any order", () => {
    const state = run([{ type: "focus", index: 4, count: COUNT }], skipped(M));
    expect(state).toMatchObject({ revealing: 4, focusedIndex: 4 });
  });

  it("revealing one card keeps the other mystery cards face-down", () => {
    const state = run([{ type: "requestReveal", index: 3 }, { type: "revealComplete" }], skipped(M));
    expect(isHidden(state, 3)).toBe(false);
    expect(isHidden(state, 2)).toBe(true);
    expect(isHidden(state, 4)).toBe(true);
  });
});

describe("skipping", () => {
  it("jumps from the rip or from browsing to the line-up with the special cards still face-down", () => {
    for (const from of [opened(), browsing(), atCard(LAST)]) {
      expect(boosterFlowReducer(from, { type: "skip" })).toMatchObject({ phase: "revealed", revealed: [], revealing: null, focusedIndex: null });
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
    expect(state).toMatchObject({ revealing: LAST, revealed: [], focusedIndex: LAST, revealToken: 1 });
  });

  it("Space / requestReveal does the same", () => {
    const state = run([{ type: "requestReveal", index: LAST }], skipped());
    expect(state).toMatchObject({ revealing: LAST, focusedIndex: LAST, revealToken: 1 });
  });

  it("plays the reveal only once", () => {
    let state = run([{ type: "requestReveal", index: LAST }, { type: "revealComplete" }], skipped());
    expect(state).toMatchObject({ phase: "revealed", revealed: [LAST], revealing: null, focusedIndex: LAST });
    const token = state.revealToken;
    state = run([{ type: "focus", index: null, count: COUNT }, { type: "focus", index: LAST, count: COUNT }], state);
    expect(state.revealToken).toBe(token);
    expect(state.focusedIndex).toBe(LAST);
    expect(boosterFlowReducer(state, { type: "requestReveal", index: LAST })).toBe(state);
  });

  it("only mystery cards can be revealed", () => {
    const state = skipped();
    expect(boosterFlowReducer(state, { type: "requestReveal", index: 1 })).toBe(state);
  });

  it("other cards can be inspected freely, and put back", () => {
    let state = run([{ type: "focus", index: 2, count: COUNT }], skipped());
    expect(state.focusedIndex).toBe(2);
    expect(state.revealing).toBeNull();
    state = run([{ type: "focus", index: 0, count: COUNT }], state);
    expect(state.focusedIndex).toBe(0);
    state = run([{ type: "focus", index: null, count: COUNT }], state);
    expect(state.focusedIndex).toBeNull();
  });

  it("cannot focus anything while the reveal plays or outside the line-up", () => {
    const revealing = run([{ type: "requestReveal", index: LAST }], skipped());
    expect(boosterFlowReducer(revealing, { type: "focus", index: 1, count: COUNT })).toBe(revealing);
    expect(boosterFlowReducer(browsing(), { type: "focus", index: 1, count: COUNT })).toEqual(browsing());
  });
});

describe("a new pack", () => {
  it("resets to sealed but keeps counting reveal requests", () => {
    const state = run([{ type: "requestReveal", index: LAST }, { type: "revealComplete" }, { type: "reset" }], skipped());
    expect(state).toMatchObject({ ...initialFlowState, revealToken: 1 });
  });
});

describe("Space", () => {
  it("opens, skips, reveals and starts the next pack depending on where the flow is", () => {
    expect(spaceAction(initialFlowState)).toBe("open");
    expect(spaceAction(opened())).toBe("skip");
    expect(spaceAction(browsing())).toBe("skip");
    expect(spaceAction(skipped())).toBe("reveal");
    const revealedAll = run([{ type: "requestReveal", index: LAST }, { type: "revealComplete" }], skipped());
    expect(spaceAction(revealedAll)).toBe("next");
  });

  it("does nothing while a reveal plays", () => {
    expect(spaceAction(run([next()], atCard(LAST)))).toBeNull();
    expect(spaceAction(run([{ type: "requestReveal", index: LAST }], skipped()))).toBeNull();
  });
});

describe("full runs", () => {
  it("browse every card, then reveal the last one", () => {
    const state = run([
      { type: "open", count: COUNT, mystery: [LAST] },
      { type: "emerged" },
      ...nexts(COUNT),
      { type: "revealComplete" },
      next(),
    ]);
    expect(state).toMatchObject({ phase: "revealed", revealed: [LAST], focusedIndex: null });
    expect(state.revealToken).toBe(1);
  });

  it("skip straight to the line-up, then reveal by inspecting the card", () => {
    const state = run([
      { type: "open", count: COUNT, mystery: [LAST] },
      { type: "skip" },
      { type: "focus", index: LAST, count: COUNT },
      { type: "revealComplete" },
    ]);
    expect(state).toMatchObject({ phase: "revealed", revealed: [LAST], revealing: null, focusedIndex: LAST });
    expect(state.revealToken).toBe(1);
  });
});
