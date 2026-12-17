import { pointsOf, tierOf } from "../boardLayout";

/**
 * Dice view = the diamond board turned 135 degrees clockwise, which makes it a square with T1 in the bottom-right.
 * Display column x (0 = left) and display row y (0 = top) read the raw grid transposed: grid[x][y].
 *   grid[19][19] (T1)  -> bottom-right      grid[0][0]  (T39) -> top-left
 *   grid[0][19]        -> bottom-left       grid[19][0]       -> top-right
 * tierOf(row, col) is symmetric, so tier/points of a display cell are tierOf(x, y).
 */
export type DiceCell = { name: string; row: number; col: number; tier: number; points: number };

export function diceCellAt(grid: string[][], x: number, y: number): DiceCell {
  const size = grid.length;
  return { name: grid[x]?.[y] ?? "", row: x, col: y, tier: tierOf(x, y, size), points: pointsOf(x, y, size) };
}

/** Whole board as display rows: result[y][x]. */
export function diceBoard(grid: string[][]): DiceCell[][] {
  const size = grid.length;
  return Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => diceCellAt(grid, x, y)));
}
