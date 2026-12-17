import { describe, expect, it } from "vitest";
import { diceBoard, diceCellAt } from "./diceLayout";

const size = 20;
const grid = Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => `${row},${col}`));

describe("dice layout (135 degree clockwise = transpose)", () => {
  it("puts T1 bottom-right and T39 top-left", () => {
    expect(diceCellAt(grid, 19, 19)).toMatchObject({ name: "19,19", tier: 1, points: 39 });
    expect(diceCellAt(grid, 0, 0)).toMatchObject({ name: "0,0", tier: 39, points: 1 });
  });
  it("maps the side corners", () => {
    expect(diceCellAt(grid, 0, 19).name).toBe("0,19"); // bottom-left
    expect(diceCellAt(grid, 19, 0).name).toBe("19,0"); // top-right
  });
  it("is symmetric in tier", () => {
    expect(diceCellAt(grid, 3, 7).tier).toBe(diceCellAt(grid, 7, 3).tier);
  });
  it("has board[y][x] orientation", () => {
    const board = diceBoard(grid);
    expect(board[19][19].tier).toBe(1);
    expect(board[0][0].tier).toBe(39);
    expect(board[5][2].name).toBe("2,5");
  });
});
