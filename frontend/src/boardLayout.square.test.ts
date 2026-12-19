import { describe, expect, it } from "vitest";
import { diamondRows, squareRows, tierOf } from "./boardLayout";

describe("squareRows", () => {
  const grid = Array.from({ length: 4 }, (_, r) => Array.from({ length: 4 }, (_, c) => `${r}-${c}`));

  it("is a size x size square with every slot exactly once", () => {
    const rows = squareRows(grid);
    expect(rows).toHaveLength(4);
    rows.forEach((row) => expect(row).toHaveLength(4));
    const keys = new Set(rows.flat().map((cell) => `${cell.row}:${cell.col}`));
    expect(keys.size).toBe(16);
    expect(rows.flat().length).toBe(diamondRows(grid).flat().length);
  });

  it("transposes like the dice view: screen (x, y) shows grid[x][y]", () => {
    const rows = squareRows(grid);
    expect(rows[1][3]).toEqual({ name: "3-1", row: 3, col: 1 });
    expect(rows[0][0].name).toBe("0-0");
  });

  it("puts tier 1 bottom-right and the top tier top-left", () => {
    const rows = squareRows(grid);
    const last = rows[3][3];
    const first = rows[0][0];
    expect(tierOf(last.row, last.col, 4)).toBe(1);
    expect(tierOf(first.row, first.col, 4)).toBe(7);
  });
});
