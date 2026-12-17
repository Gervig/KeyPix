import { describe, expect, it } from "vitest";
import { diceBoard } from "./diceLayout";
import {
  blockContains, cellKey, clampAnchor, eligibleFirstRolls, freeChoiceCells, lineCells, secondRollValues, randomBoard, tieredBoard, totalScore,
} from "./diceLogic";

const size = 20;
const grid = Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => `${row},${col}`));

describe("tiered block", () => {
  it("clamps the anchor so the block never leaves or shrinks", () => {
    expect(clampAnchor(0, 0, 6, size)).toEqual({ x: 5, y: 5 });
    expect(clampAnchor(25, 30, 6, size)).toEqual({ x: 19, y: 19 });
    expect(clampAnchor(10, 3, 6, size)).toEqual({ x: 10, y: 5 });
  });
  it("extends up and left from the bottom-right anchor", () => {
    const block = tieredBoard(grid, { x: 19, y: 19 }, 4);
    expect(block).toHaveLength(4);
    expect(block[3][3].tier).toBe(1);
    expect(block[0][0].tier).toBe(7);
    expect(blockContains({ x: 19, y: 19 }, 4, 16, 16)).toBe(true);
    expect(blockContains({ x: 19, y: 19 }, 4, 15, 16)).toBe(false);
  });
  it("20 x 20 anchored at the corner is the whole board", () => {
    expect(tieredBoard(grid, { x: 3, y: 3 }, 20)).toEqual(diceBoard(grid));
  });
});

describe("random board", () => {
  it("is deterministic per seed and has distinct cards", () => {
    const a = randomBoard(grid, 6, "123456");
    const b = randomBoard(grid, 6, "123456");
    expect(a).toEqual(b);
    expect(new Set(a.flat().map((card) => card.name)).size).toBe(36);
    expect(randomBoard(grid, 6, "654321")).not.toEqual(a);
  });
});

describe("rolls", () => {
  const cells = tieredBoard(grid, { x: 19, y: 19 }, 4);
  it("excludes the intersection from the clickable line cells", () => {
    const cellsOnLine = lineCells(cells, new Set(), 2, "both");
    expect(cellsOnLine.some((cell) => cell.x === 1 && cell.y === 1)).toBe(false);
    expect(cellsOnLine).toHaveLength(6);
  });
  it("excludes taken cards", () => {
    const taken = new Set([cellKey(1, 0)]);
    expect(lineCells(cells, taken, 2, "both").some((cell) => cell.x === 1 && cell.y === 0)).toBe(false);
  });
  it("second roll can land anywhere on the line, taken cards give a free choice of the rest", () => {
    const line = { kind: "column" as const, index: 1 };
    expect(secondRollValues(4)).toEqual([1, 2, 3, 4]);
    expect(freeChoiceCells(cells, new Set(), line)).toHaveLength(4);
    const free = freeChoiceCells(cells, new Set([cellKey(1, 2)]), line);
    expect(free).toEqual([{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 3 }]);
  });
  it("first rolls skip values with no clickable cards", () => {
    const empty = tieredBoard(grid, { x: 19, y: 19 }, 2);
    const taken = new Set([cellKey(0, 0), cellKey(1, 0), cellKey(0, 1), cellKey(1, 1)]);
    expect(eligibleFirstRolls(empty, new Set())).toEqual([1, 2]);
    expect(eligibleFirstRolls(empty, taken)).toEqual([]);
  });
  it("scores the chosen cards", () => {
    expect(totalScore([cells[3][3], cells[0][0]])).toBe(39 + 33);
  });
});
