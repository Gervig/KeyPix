import { describe, expect, it } from "vitest";
import { pointsOf } from "./boardLayout";
import { seededRandom } from "./random";
import { assignMazeCards, type MazeCard, type MazeSlot } from "./mazeLogic";

const SIZE = 20;
const cards: MazeCard[] = Array.from({ length: SIZE * SIZE }, (_, id) => ({
  id,
  points: pointsOf(Math.floor(id / SIZE), id % SIZE, SIZE),
}));
const pointsById = new Map(cards.map((card) => [card.id, card.points]));

const GRID = 9;
const slots: MazeSlot[] = Array.from({ length: GRID * GRID }, (_, position) => ({
  position,
  distance: Math.max(Math.abs(Math.floor(position / GRID) - 4), Math.abs((position % GRID) - 4)),
})).filter((slot) => slot.distance > 0);

function run(seed: string, mode: "balanced" | "random" = "balanced") {
  return assignMazeCards(cards, slots, mode, seededRandom(seed));
}

describe("assignMazeCards", () => {
  it("fills every slot once, without repeating a card", () => {
    const placed = run("1");
    expect(placed.size).toBe(slots.length);
    expect(new Set(placed.values()).size).toBe(slots.length);
  });

  it("is deterministic for a seed", () => {
    expect([...run("42")]).toEqual([...run("42")]);
  });

  it("still rewards the outer rings with better cards", () => {
    const placed = run("7");
    const average = (distance: number) => {
      const own = slots.filter((slot) => slot.distance === distance);
      return own.reduce((sum, slot) => sum + (pointsById.get(placed.get(slot.position)!) ?? 0), 0) / own.length;
    };
    const rings = [1, 2, 3, 4].map(average);
    expect(rings[0]).toBeLessThan(rings[1]);
    expect(rings[1]).toBeLessThan(rings[2]);
    expect(rings[2]).toBeLessThan(rings[3]);
  });

  it("gives the inner ring a wide, changing set of cards instead of the same few", () => {
    const inner = slots.filter((slot) => slot.distance === 1).map((slot) => slot.position);
    const seen = new Set<number>();
    const spread: number[] = [];
    for (let game = 0; game < 30; game += 1) {
      const placed = run(`game-${game}`);
      const points = inner.map((position) => pointsById.get(placed.get(position)!)!);
      points.forEach((value) => spread.push(value));
      inner.forEach((position) => seen.add(placed.get(position)!));
    }
    // 30 games x 8 inner cells: many distinct cards, over many tiers (points 1..39 = tier 39..1)
    expect(seen.size).toBeGreaterThan(100);
    expect(new Set(spread).size).toBeGreaterThanOrEqual(12);
  });

  it("copes with a board that has fewer cards than slots", () => {
    const few = cards.slice(0, 30);
    const placed = assignMazeCards(few, slots, "balanced", seededRandom("x"));
    expect(placed.size).toBe(30);
    expect(new Set(placed.values()).size).toBe(30);
  });

  it("random mode ignores points", () => {
    const placed = run("5", "random");
    expect(placed.size).toBe(slots.length);
  });
});
