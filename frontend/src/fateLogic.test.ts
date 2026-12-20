import { describe, expect, it } from "vitest";
import { canPlayContextualized, fittingContexts, contextGroups, contextOf, drawPool, evaluate, snapshotFateCards, validateDraft, type FateCard } from "./fateLogic";

const SIZE = 8;
function boardWith(contexts: number): string[][] {
  const grid = Array.from({ length: SIZE }, () => Array.from({ length: SIZE }, () => ""));
  let n = 0;
  for (let row = 0; row < SIZE; row += 1) {
    for (let col = 0; col < SIZE; col += 1) {
      if (row + col >= SIZE + 3) continue;
      grid[row][col] = `Card ${n} (Ctx${n % contexts})`;
      n += 1;
    }
  }
  return grid;
}
const card = (name: string, points: number): FateCard => ({ name, row: 0, col: 0, tier: 40 - points, points });

describe("contexts", () => {
  it("reads the first bracketed context", () => {
    expect(contextOf("Sandy (SDV)")).toBe("SDV");
    expect(contextOf("Pikachu")).toBeNull();
    expect(contextOf("Odd ()")).toBeNull();
  });
  it("groups case-insensitively and applies the minimum size", () => {
    const cards = ["A (X)", "B (x)", "C (Y)", "Loner"].map((name, i) => ({ name, row: 0, col: i, tier: 1, points: 39 }));
    expect(contextGroups(cards, 2).map((group) => group.cards.length)).toEqual([2]);
    expect(contextGroups(cards, 1)).toHaveLength(2);
  });
});

describe("drawPool", () => {
  const grid = boardWith(3);
  it("is deterministic for a seed and differs between seeds", () => {
    expect(drawPool(grid, 3, "1", "random")).toEqual(drawPool(grid, 3, "1", "random"));
    const names = new Set(Array.from({ length: 20 }, (_, i) => drawPool(grid, 3, String(i), "random")!.cards.map((c) => c.name).sort().join("|")));
    expect(names.size).toBeGreaterThan(5);
  });
  it("random pools hold n cards from n different tiers, spread over the range", () => {
    for (let seed = 0; seed < 50; seed += 1) {
      const pool = drawPool(grid, 4, String(seed), "random")!;
      expect(pool.cards).toHaveLength(4);
      expect(new Set(pool.cards.map((c) => c.tier)).size).toBe(4);
      expect(pool.context).toBeNull();
      const tiers = pool.cards.map((c) => c.tier).sort((a, b) => a - b);
      expect(tiers[3] - tiers[0]).toBeGreaterThanOrEqual(4);
    }
  });
  it("contextualized pools come from one context with at least n cards", () => {
    for (let seed = 0; seed < 30; seed += 1) {
      const pool = drawPool(grid, 3, String(seed), "contextualized")!;
      expect(pool.cards).toHaveLength(3);
      expect(new Set(pool.cards.map((c) => contextOf(c.name))).size).toBe(1);
      expect(new Set(pool.cards.map((c) => c.name)).size).toBe(3);
    }
  });
  it("contextualized prefers different tiers", () => {
    const pool = drawPool(grid, 3, "5", "contextualized")!;
    expect(new Set(pool.cards.map((c) => c.tier)).size).toBe(3);
  });
  it("returns null when the board cannot supply a pool", () => {
    expect(drawPool(boardWith(30), 3, "1", "contextualized")).toBeNull();
    expect(canPlayContextualized(boardWith(30), 3)).toBe(false);
    expect(canPlayContextualized(grid, 3)).toBe(true);
    expect(drawPool(snapshotFateCards(grid).length ? [[""]] : [[""]], 3, "1", "random")).toBeNull();
  });
});

describe("choosing a context", () => {
  const grid = boardWith(3);
  it("lists only contexts that fit the slot count", () => {
    const sizes = fittingContexts(grid, 5).map((option) => option.size);
    expect(sizes.length).toBeGreaterThan(0);
    expect(sizes.every((size) => size >= 5)).toBe(true);
    expect(fittingContexts(boardWith(30), 3)).toEqual([]);
  });
  it("draws the pool from the chosen context whatever the seed", () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const pool = drawPool(grid, 3, String(seed), "contextualized", "ctx2")!;
      expect(pool.context).toBe("Ctx2");
      expect(pool.cards.every((c) => contextOf(c.name) === "Ctx2")).toBe(true);
    }
  });
  it("ignores an unknown context and ignores the context in random mode", () => {
    expect(drawPool(grid, 3, "1", "contextualized", "nope")?.context).toBeTruthy();
    expect(drawPool(grid, 3, "1", "random", "ctx2")?.context).toBeNull();
  });
});

describe("duplicate names on the board", () => {
  it("never put the same card in a pool twice", () => {
    const grid = boardWith(3);
    // the same name listed again in several other slots (different tiers)
    grid[0][0] = "Dup (Ctx0)"; grid[3][3] = "Dup (Ctx0)"; grid[5][1] = "dup (ctx0)"; grid[1][6] = "Dup (Ctx0)";
    for (const mode of ["random", "contextualized"] as const) {
      for (let seed = 0; seed < 300; seed += 1) {
        const pool = drawPool(grid, 5, String(seed), mode);
        if (!pool) continue;
        const names = pool.cards.map((card) => card.name.toLowerCase());
        expect(new Set(names).size).toBe(names.length);
      }
    }
    const cards = snapshotFateCards(grid).filter((card) => card.name.toLowerCase() === "dup (ctx0)");
    expect(cards).toHaveLength(1);
  });
});

describe("evaluate", () => {
  const best = card("Best", 39);
  const mid = card("Mid", 20);
  const worst = card("Worst", 2);
  const kmk = [{ name: "Kiss", rank: 2 }, { name: "Marry", rank: 1 }, { name: "Kill", rank: 3 }];

  it("a perfect answer is all correct and keeps the player's cards", () => {
    const verdicts = evaluate(kmk, [mid, best, worst]);
    expect(verdicts.every((v) => v.correct)).toBe(true);
    expect(verdicts.map((v) => v.ideal.name)).toEqual(["Mid", "Best", "Worst"]);
  });
  it("shows the ideal card per slot when the player got it wrong", () => {
    const verdicts = evaluate(kmk, [best, worst, mid]); // best->Kiss(#2), worst->Marry(#1), mid->Kill(#3)
    expect(verdicts.map((v) => v.correct)).toEqual([false, false, false]);
    expect(verdicts.map((v) => v.ideal.name)).toEqual(["Mid", "Best", "Worst"]);
  });
  it("counts partial matches", () => {
    const verdicts = evaluate(kmk, [worst, best, mid]); // Marry right, other two swapped
    expect(verdicts.map((v) => v.correct)).toEqual([false, true, false]);
  });
  it("slots that share a rank accept their cards in any order", () => {
    const slots = [{ name: "A", rank: 1 }, { name: "B", rank: 1 }, { name: "C", rank: 2 }];
    const ok = evaluate(slots, [mid, best, worst]);
    expect(ok.map((v) => v.correct)).toEqual([true, true, true]);
    expect(evaluate(slots, [best, worst, mid]).map((v) => v.correct)).toEqual([true, false, false]);
  });
  it("equally valued cards are interchangeable", () => {
    const twin = card("Twin", 39);
    const verdicts = evaluate([{ name: "A", rank: 1 }, { name: "B", rank: 2 }], [twin, card("Low", 3)]);
    expect(verdicts.every((v) => v.correct)).toBe(true);
    const tied = evaluate([{ name: "A", rank: 1 }, { name: "B", rank: 2 }], [card("T1", 20), card("T2", 20)]);
    expect(tied.every((v) => v.correct)).toBe(true);
  });
});

describe("validateDraft", () => {
  it("accepts a good draft and flags problems", () => {
    expect(validateDraft("T", [{ name: "a", rank: 1 }, { name: "b", rank: 5 }])).toEqual([]);
    expect(validateDraft(" ", [{ name: "a", rank: 1 }])).toHaveLength(2);
    expect(validateDraft("T", [{ name: "", rank: 1 }, { name: "b", rank: 9 }])).toHaveLength(2);
  });
});
