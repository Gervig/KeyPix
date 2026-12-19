import { describe, expect, it } from "vitest";
import type { BoardState } from "./boardLayout";
import { applyOp, reconcileCards, renameInOps, replayWithout, type StagedOp } from "./stagedChanges";

const base = (): BoardState => ({ grid: [["A", "B", ""], ["C", "", ""], ["", "", ""]], todos: ["T"] });
let id = 0;
const op = (o: Omit<StagedOp, "id">): StagedOp => ({ id: ++id, ...o });

describe("staged changes", () => {
  it("replaying all ops reproduces the edits", () => {
    const ops = [
      op({ card: "A", from: { row: 0, col: 0 }, to: { row: 2, col: 2 }, occupant: "" }),
      op({ card: "T", from: null, to: { row: 0, col: 0 }, occupant: "" }),
    ];
    const { state, dropped } = replayWithout(base(), ops, null);
    expect(dropped).toHaveLength(0);
    expect(state.grid[2][2]).toBe("A");
    expect(state.grid[0][0]).toBe("T");
    expect(state.todos).toEqual([]);
  });

  it("reverting an independent op keeps the others", () => {
    const ops = [
      op({ card: "A", from: { row: 0, col: 0 }, to: { row: 2, col: 2 }, occupant: "" }),
      op({ card: "C", from: { row: 1, col: 0 }, to: { row: 1, col: 2 }, occupant: "" }),
    ];
    const { state, dropped, kept } = replayWithout(base(), ops, ops[0].id);
    expect(dropped).toHaveLength(0);
    expect(kept).toHaveLength(1);
    expect(state.grid[0][0]).toBe("A");
    expect(state.grid[1][2]).toBe("C");
  });

  it("reverting an op drops the later ops that depend on it", () => {
    const first = op({ card: "A", from: { row: 0, col: 0 }, to: { row: 2, col: 2 }, occupant: "" });
    const second = op({ card: "A", from: { row: 2, col: 2 }, to: { row: 2, col: 1 }, occupant: "" });
    const third = op({ card: "C", from: { row: 1, col: 0 }, to: { row: 1, col: 1 }, occupant: "" });
    const { state, dropped } = replayWithout(base(), [first, second, third], first.id);
    expect(dropped.map((o) => o.id)).toEqual([second.id]);
    expect(state.grid[0][0]).toBe("A");
    expect(state.grid[1][1]).toBe("C");
  });

  it("a swap needs the same occupant to be there", () => {
    const swap = op({ card: "A", from: { row: 0, col: 0 }, to: { row: 0, col: 1 }, occupant: "B" });
    expect(applyOp(base(), swap)?.grid[0]).toEqual(["B", "A", ""]);
    const moved = base();
    moved.grid[0][1] = "";
    expect(applyOp(moved, swap)).toBeNull();
  });

  it("sends a board card to TODO and back", () => {
    const toTodo = op({ card: "B", from: { row: 0, col: 1 }, to: null, occupant: "" });
    const { state } = replayWithout(base(), [toTodo], null);
    expect(state.grid[0][1]).toBe("");
    expect(state.todos[0]).toBe("B");
  });

  it("reconciles cards added or deleted while editing", () => {
    const replayed = base();
    const current: BoardState = { grid: [["A", "", ""], ["C", "", ""], ["", "", ""]], todos: ["New", "T"] };
    const out = reconcileCards(replayed, current);
    expect(out.grid[0][1]).toBe("");
    expect(out.todos).toEqual(["New", "T"]);
  });

  it("renames cards inside ops", () => {
    const ops = [op({ card: "A", from: { row: 0, col: 0 }, to: { row: 0, col: 1 }, occupant: "B" })];
    expect(renameInOps(ops, "A", "A2")[0].card).toBe("A2");
    expect(renameInOps(ops, "B", "B2")[0].occupant).toBe("B2");
  });
});
