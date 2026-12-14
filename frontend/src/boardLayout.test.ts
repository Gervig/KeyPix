import { describe, expect, it } from "vitest";
import {
  applyMove,
  countFilled,
  diamondRows,
  diffMoves,
  pointsOf,
  slotRef,
  tierOf,
} from "./boardLayout";

describe("board layout", () => {
  it("formats corner refs and tiers", () => {
    expect(slotRef(19, 19)).toBe("T20");
    expect(tierOf(19, 19, 20)).toBe(1);
    expect(pointsOf(19, 19, 20)).toBe(39);
    expect(tierOf(0, 0, 20)).toBe(39);
    expect(pointsOf(0, 0, 20)).toBe(1);
  });

  it("keeps diamond coordinates", () => {
    const grid = [["A", ""], ["B", "C"]];
    expect(diamondRows(grid)[0]).toEqual([{ name: "C", row: 1, col: 1 }]);
    expect(diamondRows(grid)[2]).toEqual([{ name: "A", row: 0, col: 0 }]);
  });

  it("moves and swaps board cards", () => {
    const state = { grid: [["A", ""], ["B", "C"]], todos: ["D"] };
    expect(applyMove(state, { type: "board", row: 0, col: 0 }, { type: "board", row: 0, col: 1 }).grid[0]).toEqual(["", "A"]);
    expect(applyMove(state, { type: "board", row: 0, col: 0 }, { type: "board", row: 1, col: 1 }).grid).toEqual([["C", ""], ["B", "A"]]);
  });

  it("moves cards to and from TODO", () => {
    const state = { grid: [["A", ""], ["B", "C"]], todos: ["D"] };
    expect(applyMove(state, { type: "board", row: 0, col: 0 }, { type: "todo" })).toEqual({
      grid: [["", ""], ["B", "C"]],
      todos: ["A", "D"],
    });
    expect(applyMove(state, { type: "todo", name: "D" }, { type: "board", row: 0, col: 1 }).grid[0]).toEqual(["A", "D"]);
  });

  it("counts filled slots and reports diffs", () => {
    const base = { grid: [["A", ""], ["B", "C"]], todos: ["D"] };
    const draft = applyMove(base, { type: "board", row: 0, col: 0 }, { type: "todo" });
    expect(countFilled(base.grid)).toBe(3);
    expect(diffMoves(base, draft)).toContainEqual(expect.objectContaining({ card: "A", from: "A1", to: "TODO" }));
  });

  it("never loses or duplicates cards over random moves", () => {
    let seed = 123456789;
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x80000000;
    };
    for (let iteration = 0; iteration < 500; iteration += 1) {
      let state = { grid: [["A", "B"], ["C", "D"]], todos: [] as string[] };
      for (let step = 0; step < 20; step += 1) {
        const fromBoard = random() > 0.5;
        const toBoard = random() > 0.5;
        const from = fromBoard
          ? { type: "board" as const, row: Math.floor(random() * 2), col: Math.floor(random() * 2) }
          : { type: "todo" as const, name: state.todos[Math.floor(random() * state.todos.length)] };
        const to = toBoard
          ? { type: "board" as const, row: Math.floor(random() * 2), col: Math.floor(random() * 2) }
          : { type: "todo" as const };
        if (from.type === "todo" && to.type === "todo") continue;
        state = applyMove(state, from, to);
        const names = [...state.grid.flat().filter(Boolean), ...state.todos];
        expect(names.sort()).toEqual(["A", "B", "C", "D"].sort());
      }
    }
  });
});
