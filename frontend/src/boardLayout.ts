export type BoardState = { grid: string[][]; todos: string[] };

export function slotRef(row: number, col: number): string {
  let column = col + 1;
  let letters = "";
  while (column > 0) {
    column -= 1;
    letters = String.fromCharCode(65 + (column % 26)) + letters;
    column = Math.floor(column / 26);
  }
  return `${letters}${row + 1}`;
}

export function tierOf(row: number, col: number, size: number): number {
  return 2 * (size - 1) - (row + col) + 1;
}

export function pointsOf(row: number, col: number, size: number): number {
  return 40 - tierOf(row, col, size);
}

export function diamondRows(grid: string[][]): { name: string; row: number; col: number }[][] {
  const size = grid.length;
  const rows: { name: string; row: number; col: number }[][] = [];
  for (let sum = (size - 1) * 2; sum >= 0; sum -= 1) {
    const row: { name: string; row: number; col: number }[] = [];
    for (let rowIndex = Math.min(size - 1, sum); rowIndex >= Math.max(0, sum - (size - 1)); rowIndex -= 1) {
      const col = sum - rowIndex;
      if (col >= 0 && col < size) row.push({ name: grid[rowIndex][col], row: rowIndex, col });
    }
    if (row.length) rows.push(row);
  }
  return rows;
}

/** Square view (same orientation as the Dice game): the diamond rotated into a size x size square.
 * Screen cell (x, y) shows grid[x][y]; tier 1 ends up bottom-right. Cells keep their real row/col. */
export function squareRows(grid: string[][]): { name: string; row: number; col: number }[][] {
  const size = grid.length;
  return Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => ({ name: grid[x][y], row: x, col: y })));
}

export type BoardLayoutMode = "square" | "diamond";
export const BOARD_LAYOUT_KEY = "keypix-edit-board-layout";

export function readBoardLayout(): BoardLayoutMode {
  try {
    return window.localStorage.getItem(BOARD_LAYOUT_KEY) === "diamond" ? "diamond" : "square";
  } catch {
    return "square";
  }
}

/** Hue for a tier: T1 (most points) is warm gold, the top tier is cool blue. */
export function tierHue(tier: number, size: number) {
  const f = (tier - 1) / Math.max(1, 2 * size - 2);
  return Math.round(50 + 180 * f);
}

export type BoardLocation =
  | { type: "board"; row: number; col: number }
  | { type: "todo"; name?: string };

export function applyMove(
  state: BoardState,
  from: BoardLocation,
  to: BoardLocation,
): BoardState {
  const grid = state.grid.map((row) => row.slice());
  const todos = state.todos.slice();

  if (from.type === "todo" && to.type === "todo") return { grid, todos };

  if (from.type === "board" && to.type === "board") {
    if (from.row === to.row && from.col === to.col) return { grid, todos };
    const card = grid[from.row][from.col];
    const occupant = grid[to.row][to.col];
    if (!card) return { grid, todos };
    grid[from.row][from.col] = occupant;
    grid[to.row][to.col] = card;
    return { grid, todos };
  }

  if (from.type === "board" && to.type === "todo") {
    const card = grid[from.row][from.col];
    if (!card) return { grid, todos };
    grid[from.row][from.col] = "";
    const rest = todos.filter((name) => name !== card);
    return { grid, todos: [card, ...rest] };
  }

  if (from.type === "todo" && to.type === "board") {
    const cardIndex = from.name
      ? todos.findIndex((name) => name === from.name)
      : 0;
    if (cardIndex < 0) return { grid, todos };
    const card = todos[cardIndex];
    if (!card) return { grid, todos };
    const occupant = grid[to.row][to.col];
    grid[to.row][to.col] = card;
    if (occupant) {
      const rest = todos.filter((name) => name !== card && name !== occupant);
      todos.splice(0, todos.length, occupant, ...rest);
    } else {
      todos.splice(cardIndex, 1);
    }
    return { grid, todos };
  }
  return { grid, todos };
}

export type MoveDiff = { card: string; from: string; to: string; pointsDelta: number };

export function diffMoves(base: BoardState, draft: BoardState): MoveDiff[] {
  const size = base.grid.length;
  const changes: MoveDiff[] = [];
  const positions = (state: BoardState) => {
    const map = new Map<string, { row: number; col: number } | null>();
    for (let row = 0; row < state.grid.length; row += 1) {
      for (let col = 0; col < state.grid[row].length; col += 1) {
        if (state.grid[row][col]) map.set(state.grid[row][col], { row, col });
      }
    }
    state.todos.forEach((name) => {
      if (!map.has(name)) map.set(name, null);
    });
    return map;
  };
  const basePositions = positions(base);
  const draftPositions = positions(draft);
  const names = new Set([...basePositions.keys(), ...draftPositions.keys()]);
  names.forEach((card) => {
    const before = basePositions.get(card);
    const after = draftPositions.get(card);
    if (before && after && before.row === after.row && before.col === after.col) return;
    if (before === after) return;
    if (before === null && after === null) return;
    let from = "TODO";
    let to = "TODO";
    let pointsDelta = 0;
    if (before) {
      from = slotRef(before.row, before.col);
      pointsDelta -= pointsOf(before.row, before.col, size);
    }
    if (after) {
      to = slotRef(after.row, after.col);
      pointsDelta += pointsOf(after.row, after.col, size);
    }
    changes.push({ card, from, to, pointsDelta });
  });
  return changes;
}

export function countFilled(grid: string[][]): number {
  return grid.reduce((total, row) => total + row.filter(Boolean).length, 0);
}
