import { describe, expect, it } from "vitest";
import { diceBoard } from "./diceLayout";
import {
  blockContains, cellKey, clampAnchor, eligibleFirstRolls, freeChoiceCells, keyToMove, lineCells, moveAlongLine, moveToLineKind, secondRollValues, randomBoard, tieredBoard, totalScore,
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

describe("keyboard play", () => {
  const cells = randomBoard(grid, 5, "7");
  const none = new Set<string>();

  it("maps WASD and arrow keys to movements, ignoring everything else", () => {
    expect(["a", "A", "ArrowLeft"].map(keyToMove)).toEqual(["left", "left", "left"]);
    expect(["d", "ArrowRight"].map(keyToMove)).toEqual(["right", "right"]);
    expect(["w", "ArrowUp"].map(keyToMove)).toEqual(["up", "up"]);
    expect(["s", "ArrowDown"].map(keyToMove)).toEqual(["down", "down"]);
    expect(keyToMove("q")).toBeNull();
    expect(keyToMove(" ")).toBeNull();
  });
  it("horizontal movement selects the row, vertical movement the column", () => {
    expect(moveToLineKind("left")).toBe("row");
    expect(moveToLineKind("right")).toBe("row");
    expect(moveToLineKind("up")).toBe("column");
    expect(moveToLineKind("down")).toBe("column");
  });
  it("moves along a row and ignores the other direction", () => {
    const row = { kind: "row" as const, index: 2 };
    expect(moveAlongLine(cells, none, row, { x: 1, y: 2 }, "right")).toEqual({ x: 2, y: 2 });
    expect(moveAlongLine(cells, none, row, { x: 1, y: 2 }, "left")).toEqual({ x: 0, y: 2 });
    expect(moveAlongLine(cells, none, row, { x: 1, y: 2 }, "up")).toEqual({ x: 1, y: 2 });
    expect(moveAlongLine(cells, none, row, { x: 0, y: 2 }, "left")).toEqual({ x: 0, y: 2 });
    expect(moveAlongLine(cells, none, row, { x: 4, y: 2 }, "right")).toEqual({ x: 4, y: 2 });
  });
  it("moves along a column and skips cards that are already taken", () => {
    const column = { kind: "column" as const, index: 3 };
    const taken = new Set([cellKey(3, 1), cellKey(3, 2)]);
    expect(moveAlongLine(cells, taken, column, { x: 3, y: 0 }, "down")).toEqual({ x: 3, y: 3 });
    expect(moveAlongLine(cells, taken, column, { x: 3, y: 3 }, "up")).toEqual({ x: 3, y: 0 });
    expect(moveAlongLine(cells, taken, column, { x: 3, y: 3 }, "left")).toEqual({ x: 3, y: 3 });
  });
  it("starts from a taken card (the one rolled twice) and moves to the nearest free one", () => {
    const row = { kind: "row" as const, index: 0 };
    const taken = new Set([cellKey(2, 0)]);
    expect(moveAlongLine(cells, taken, row, { x: 2, y: 0 }, "right")).toEqual({ x: 3, y: 0 });
    expect(moveAlongLine(cells, taken, row, { x: 2, y: 0 }, "left")).toEqual({ x: 1, y: 0 });
  });
});
