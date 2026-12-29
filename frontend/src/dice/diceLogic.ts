import { seededRandom } from "../random";
import { diceBoard, type DiceCell } from "./diceLayout";

export type DiceMode = "random" | "tiered";
export type Line = { kind: "row" | "column"; index: number }; // index is 0-based

/** Anchor (bottom-right corner of the block) must keep an n x n block inside the size x size board. */
export function clampAnchor(x: number, y: number, n: number, size: number) {
  const clamp = (value: number) => Math.max(n - 1, Math.min(size - 1, value));
  return { x: clamp(x), y: clamp(y) };
}

export function blockContains(anchor: { x: number; y: number }, n: number, x: number, y: number) {
  return x <= anchor.x && x > anchor.x - n && y <= anchor.y && y > anchor.y - n;
}

/** n x n block whose bottom-right corner is the anchor; result[y][x] in block coordinates. */
export function tieredBoard(grid: string[][], anchor: { x: number; y: number }, n: number): DiceCell[][] {
  const full = diceBoard(grid);
  const { x, y } = clampAnchor(anchor.x, anchor.y, n, grid.length);
  return Array.from({ length: n }, (_, by) => Array.from({ length: n }, (_, bx) => full[y - n + 1 + by][x - n + 1 + bx]));
}

export function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

/** n*n distinct random cards from the whole board in a random layout (seeded). */
export function randomBoard(grid: string[][], n: number, seed: string): DiceCell[][] {
  const cards = diceBoard(grid).flat().filter((cell) => cell.name);
  if (cards.length < n * n) throw new Error(`The board has ${cards.length} cards but a ${n} x ${n} grid needs ${n * n}.`);
  const picked = shuffle(cards, seededRandom(`${seed}#dice`)).slice(0, n * n);
  return Array.from({ length: n }, (_, y) => picked.slice(y * n, y * n + n));
}

export const cellKey = (x: number, y: number) => `${x}:${y}`;

export type TakenSet = ReadonlySet<string>;

function available(cells: DiceCell[][], taken: TakenSet, x: number, y: number) {
  return Boolean(cells[y]?.[x]?.name) && !taken.has(cellKey(x, y));
}

/** Cells clickable after the first roll: the rolled row and column, minus the intersection and unavailable cards. */
export function lineCells(cells: DiceCell[][], taken: TakenSet, value: number, kind: "row" | "column" | "both") {
  const n = cells.length;
  const index = value - 1;
  const out: { x: number; y: number; kind: "row" | "column" }[] = [];
  for (let step = 0; step < n; step += 1) {
    if (step === index) continue; // intersection
    if (kind !== "row" && available(cells, taken, index, step)) out.push({ x: index, y: step, kind: "column" });
    if (kind !== "column" && available(cells, taken, step, index)) out.push({ x: step, y: index, kind: "row" });
  }
  return out;
}

/** First-roll values that leave at least one clickable card. */
export function eligibleFirstRolls(cells: DiceCell[][], taken: TakenSet): number[] {
  const values: number[] = [];
  for (let value = 1; value <= cells.length; value += 1) {
    if (lineCells(cells, taken, value, "both").length > 0) values.push(value);
  }
  return values;
}

export function isAvailable(cells: DiceCell[][], taken: TakenSet, x: number, y: number) {
  return available(cells, taken, x, y);
}

/** Second roll: any position 1..n on the chosen line. */
export function secondRollValues(n: number): number[] {
  return Array.from({ length: n }, (_, index) => index + 1);
}

/** Cards still pickable on the chosen line (intersection included). Used for the free choice. */
export function freeChoiceCells(cells: DiceCell[][], taken: TakenSet, line: Line): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let position = 0; position < cells.length; position += 1) {
    const x = line.kind === "column" ? line.index : position;
    const y = line.kind === "column" ? position : line.index;
    if (available(cells, taken, x, y)) out.push({ x, y });
  }
  return out;
}

export function cellOnLine(line: Line, value: number) {
  return line.kind === "column" ? { x: line.index, y: value - 1 } : { x: value - 1, y: line.index };
}

export function pickRandom<T>(items: T[], random: () => number = Math.random): T {
  return items[Math.floor(random() * items.length)];
}

export function totalScore(cards: DiceCell[]) {
  return cards.reduce((sum, card) => sum + card.points, 0);
}

export type MoveKey = "left" | "right" | "up" | "down";

/** Movement keys: WASD and the arrow keys. */
export function keyToMove(key: string): MoveKey | null {
  switch (key.length === 1 ? key.toLowerCase() : key) {
    case "a": case "ArrowLeft": return "left";
    case "d": case "ArrowRight": return "right";
    case "w": case "ArrowUp": return "up";
    case "s": case "ArrowDown": return "down";
    default: return null;
  }
}

/** Horizontal movement picks the row, vertical movement picks the column (after the first roll). */
export function moveToLineKind(move: MoveKey): "row" | "column" {
  return move === "left" || move === "right" ? "row" : "column";
}

/** Free choice: move the cursor along the chosen line to the next card that can still be picked.
 *  Movement across the line is ignored, so the cursor never leaves the row or column. Stays put at the end of the line. */
export function moveAlongLine(cells: DiceCell[][], taken: TakenSet, line: Line, from: { x: number; y: number }, move: MoveKey): { x: number; y: number } {
  const alongRow = line.kind === "row";
  if (alongRow !== (move === "left" || move === "right")) return from;
  const delta = move === "left" || move === "up" ? -1 : 1;
  for (let position = (alongRow ? from.x : from.y) + delta; position >= 0 && position < cells.length; position += delta) {
    const x = alongRow ? position : line.index;
    const y = alongRow ? line.index : position;
    if (available(cells, taken, x, y)) return { x, y };
  }
  return from;
}
