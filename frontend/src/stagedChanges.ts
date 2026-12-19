import { applyMove, slotRef, type BoardState } from "./boardLayout";

/**
 * One staged (unsaved) edit. Operations are recorded by card name plus the slots they touched, so a list of them can be
 * replayed on the saved board. `from`/`to` of `null` mean the TODO list.
 */
export type StagedOp = {
  id: number;
  card: string;
  from: { row: number; col: number } | null;
  to: { row: number; col: number } | null;
  /** Card that sat in the target slot when the edit was made ("" if it was empty). */
  occupant: string;
};

export function describeOp(op: StagedOp): string {
  if (!op.to) return `${op.card} → TODO`;
  const where = slotRef(op.to.row, op.to.col);
  if (op.occupant) return `${op.card} ⇄ ${op.occupant} at ${where}`;
  return op.from ? `${op.card} → ${where}` : `${op.card} from TODO → ${where}`;
}

/** Applies one op; returns null when its preconditions no longer hold (a card is not where the op expects it). */
export function applyOp(state: BoardState, op: StagedOp): BoardState | null {
  if (op.from) {
    if (state.grid[op.from.row]?.[op.from.col] !== op.card) return null;
  } else if (!state.todos.includes(op.card)) {
    return null;
  }
  if (op.to && (state.grid[op.to.row]?.[op.to.col] ?? "") !== op.occupant) return null;
  if (!op.to && !op.from) return null;
  const from = op.from ? ({ type: "board", row: op.from.row, col: op.from.col } as const) : ({ type: "todo", name: op.card } as const);
  const to = op.to ? ({ type: "board", row: op.to.row, col: op.to.col } as const) : ({ type: "todo" } as const);
  return applyMove(state, from, to);
}

export type Replay = { state: BoardState; kept: StagedOp[]; dropped: StagedOp[] };

/**
 * Replays `ops` on `base`, leaving out `skipId`. Later ops that depended on the skipped one (their preconditions fail)
 * are dropped as well and reported in `dropped`.
 */
export function replayWithout(base: BoardState, ops: StagedOp[], skipId: number | null): Replay {
  let state: BoardState = { grid: base.grid.map((row) => row.slice()), todos: base.todos.slice() };
  const kept: StagedOp[] = [];
  const dropped: StagedOp[] = [];
  for (const op of ops) {
    if (op.id === skipId) continue;
    const next = applyOp(state, op);
    if (next) {
      state = next;
      kept.push(op);
    } else {
      dropped.push(op);
    }
  }
  return { state, kept, dropped };
}

/**
 * Cards can be added to / deleted from the TODO list while editing (saved straight away, not staged). Make a replayed
 * state agree with the current draft about which cards exist.
 */
export function reconcileCards(result: BoardState, current: BoardState): BoardState {
  const exists = new Set([...current.grid.flat(), ...current.todos].filter(Boolean));
  const grid = result.grid.map((row) => row.map((name) => (name && exists.has(name) ? name : "")));
  const present = new Set([...grid.flat(), ...result.todos].filter(Boolean));
  const todos = result.todos.filter((name) => exists.has(name));
  const added = current.todos.filter((name) => !present.has(name));
  return { grid, todos: [...added, ...todos] };
}

export function renameInOps(ops: StagedOp[], from: string, to: string): StagedOp[] {
  return ops.map((op) => (op.card === from || op.occupant === from
    ? { ...op, card: op.card === from ? to : op.card, occupant: op.occupant === from ? to : op.occupant }
    : op));
}
