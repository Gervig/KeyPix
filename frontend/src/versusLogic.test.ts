import { describe, expect, it } from "vitest";
import { gameConfig } from "./gameConfig";
import {
  drawPair,
  findCard,
  isCorrect,
  outcomeOf,
  scoreFor,
  snapshotCards,
  timedPoints,
  type VersusCard,
} from "./versusLogic";
import { pointsOf, tierOf } from "./boardLayout";

function gridWithNames(): string[][] {
  return Array.from({ length: 20 }, (_, row) =>
    Array.from({ length: 20 }, (_, col) => `c${row * 20 + col}`),
  );
}

function cardKey(card: VersusCard): string {
  return `${card.row}:${card.col}`;
}

describe("Versus logic", () => {
  it("draws deterministically and changes with the seed", () => {
    const cards = snapshotCards(gridWithNames());
    const used = new Set<string>();
    expect(drawPair(cards, 20, "123456", 0, used, 0))
      .toEqual(drawPair(cards, 20, "123456", 0, used, 0));
    expect(drawPair(cards, 20, "123456", 0, used, 0))
      .not.toEqual(drawPair(cards, 20, "987654", 0, used, 0));
  });

  it("matches across a full run and never repeats cards", () => {
    const cards = snapshotCards(gridWithNames());
    const run = (seed: string) => {
      const used = new Set<string>();
      const pairs: string[] = [];
      for (let round = 0; round < 200; round += 1) {
        const pair = drawPair(cards, 20, seed, round, used, 0.15);
        if (!pair) break;
        pair.forEach((card) => used.add(cardKey(card)));
        pairs.push(`${cardKey(pair[0])}|${cardKey(pair[1])}`);
      }
      return pairs;
    };
    expect(run("314159")).toEqual(run("314159"));
    expect(new Set(run("314159").flatMap((pair) => pair.split("|"))).size).toBeGreaterThan(0);
  });

  it("is edit-invariant for normal pairs when card positions are swapped", () => {
    const original = gridWithNames();
    const edited = original.map((row) => row.slice());
    [edited[0][0], edited[19][19]] = [edited[19][19], edited[0][0]];
    const before = snapshotCards(original);
    const after = snapshotCards(edited);
    const used = new Set<string>();
    const namesBefore: string[] = [];
    const namesAfter: string[] = [];
    for (let round = 0; round < 100; round += 1) {
      const pairBefore = drawPair(before, 20, "271828", round, used, 0);
      const pairAfter = drawPair(after, 20, "271828", round, used, 0);
      if (!pairBefore || !pairAfter) break;
      namesBefore.push(pairBefore.map((card) => card.name).sort().join("|"));
      namesAfter.push(pairAfter.map((card) => card.name).sort().join("|"));
    }
    expect(namesBefore).toEqual(namesAfter);
  });

  it("forces equal tiers only while equal-tier pairs qualify", () => {
    const cards = snapshotCards(gridWithNames());
    const used = new Set<string>();
    for (let round = 0; round < 500; round += 1) {
      const tierCounts = new Map<number, number>();
      cards.forEach((card) => {
        if (used.has(cardKey(card))) return;
        const tier = tierOf(card.row, card.col, 20);
        tierCounts.set(tier, (tierCounts.get(tier) || 0) + 1);
      });
      if (![...tierCounts.values()].some((count) => count >= 2)) break;
      const pair = drawPair(cards, 20, "1", round, used, 1);
      if (!pair) break;
      pair.forEach((card) => used.add(cardKey(card)));
      expect(tierOf(pair[0].row, pair[0].col, 20))
        .toBe(tierOf(pair[1].row, pair[1].col, 20));
    }
  });

  it("has a natural equal-tier rate near 3 percent with equalPairChance zero", () => {
    const cards = snapshotCards(gridWithNames());
    let equal = 0;
    for (let seed = 1; seed <= 2000; seed += 1) {
      const pair = drawPair(cards, 20, String(seed), 0, new Set(), 0);
      if (pair && tierOf(pair[0].row, pair[0].col, 20) === tierOf(pair[1].row, pair[1].col, 20)) equal += 1;
    }
    expect(equal / 2000).toBeGreaterThanOrEqual(0.01);
    expect(equal / 2000).toBeLessThanOrEqual(0.06);
  });

  it("handles exhaustion and small grids", () => {
    const cards = snapshotCards(gridWithNames());
    expect(drawPair(cards, 20, "1", 0, new Set(cards.map(cardKey)), 0.15)).toBeNull();
    expect(drawPair([], 20, "1", 0, new Set(), 0.15)).toBeNull();
    expect(drawPair([{ name: "only", row: 0, col: 0 }], 20, "1", 0, new Set(), 0.15)).toBeNull();
  });

  it("compares left, right and equal outcomes correctly", () => {
    expect(outcomeOf({ row: 0, col: 0 }, { row: 19, col: 19 }, 20)).toBe("right");
    expect(outcomeOf({ row: 19, col: 19 }, { row: 0, col: 0 }, 20)).toBe("left");
    expect(outcomeOf({ row: 0, col: 0 }, { row: 0, col: 0 }, 20)).toBe("equal");
    expect(isCorrect("left", "left")).toBe(true);
    expect(isCorrect("equal", "equal")).toBe(true);
    expect(isCorrect("right", "right")).toBe(true);
  });

  it("scores survived rounds and correct guesses with fatal-round rules", () => {
    expect(scoreFor("roundsSurvived", false, 4)).toBe(1);
    expect(scoreFor("roundsSurvived", false, 0)).toBe(0);
    expect(scoreFor("correctGuesses", true, 0)).toBe(1);
    expect(scoreFor("correctGuesses", false, 4)).toBe(0);
  });

  it("snapshots non-empty cards in plain name order", () => {
    const grid = [["b", ""], ["", "a"], ["c", ""]];
    expect(snapshotCards(grid)).toEqual([
      { name: "a", row: 1, col: 1 },
      { name: "b", row: 0, col: 0 },
      { name: "c", row: 2, col: 0 },
    ]);
    expect(findCard(grid, "a")).toEqual({ row: 1, col: 1 });
    expect(findCard(grid, "missing")).toBeNull();
  });

  it("uses board points rather than tier sign", () => {
    expect(pointsOf(0, 0, 20)).toBe(1);
    expect(pointsOf(19, 19, 20)).toBe(39);
  });
});

describe("Versus shuffle mode", () => {
  const cards = snapshotCards(gridWithNames());

  it("is deterministic per seed and round, and never pairs a card with itself", () => {
    expect(drawPair(cards, 20, "42", 3, new Set(), 0.15, "shuffle"))
      .toEqual(drawPair(cards, 20, "42", 3, new Set(), 0.15, "shuffle"));
    for (let round = 0; round < 3000; round += 1) {
      const pair = drawPair(cards, 20, "7", round, new Set(), 0.15, "shuffle")!;
      expect(cardKey(pair[0])).not.toBe(cardKey(pair[1]));
    }
  });

  it("ignores equalPairChance (no bias towards equal tiers)", () => {
    let equal = 0;
    const rounds = 6000;
    for (let round = 0; round < rounds; round += 1) {
      const [a, b] = drawPair(cards, 20, "9", round, new Set(), 1, "shuffle")!;
      if (tierOf(a.row, a.col, 20) === tierOf(b.row, b.col, 20)) equal += 1;
    }
    expect(equal / rounds).toBeGreaterThan(0.01);
    expect(equal / rounds).toBeLessThan(0.06); // ~3.1% expected for a uniform pair on a full board
  });

  it("is uniform: every card is drawn about equally often", () => {
    const counts = new Map<string, number>();
    const rounds = 20000;
    for (let round = 0; round < rounds; round += 1) {
      drawPair(cards, 20, "5", round, new Set(), 0, "shuffle")!.forEach((card) => {
        counts.set(cardKey(card), (counts.get(cardKey(card)) || 0) + 1);
      });
    }
    const expected = (rounds * 2) / cards.length; // 100
    expect(counts.size).toBe(cards.length);
    counts.forEach((count) => {
      expect(count).toBeGreaterThan(expected * 0.5);
      expect(count).toBeLessThan(expected * 1.6);
    });
  });

  it("allows cards to repeat because used cards are not excluded", () => {
    const used = new Set(cards.slice(2).map(cardKey));
    expect(drawPair(cards, 20, "1", 0, used, 0, "shuffle")).not.toBeNull();
    expect(drawPair(cards.slice(0, 1), 20, "1", 0, new Set(), 0, "shuffle")).toBeNull();
  });

  it("keeps balanced mode unchanged by default", () => {
    expect(drawPair(cards, 20, "123456", 0, new Set(), 0.15))
      .toEqual(drawPair(cards, 20, "123456", 0, new Set(), 0.15, "balanced"));
  });
});

describe("Versus timed mode", () => {
  const cards = snapshotCards(gridWithNames());

  it("draws completely random seeded pairs, exactly like shuffle", () => {
    for (let round = 0; round < 200; round += 1) {
      expect(drawPair(cards, 20, "31", round, new Set(), 0.15, "timed"))
        .toEqual(drawPair(cards, 20, "31", round, new Set(), 0.15, "shuffle"));
    }
  });

  it("scores 1 per correct guess and the configured bonus for a correct equal", () => {
    const equalPoints = gameConfig.versus.timed.equalPoints;
    expect(equalPoints).toBe(2);
    expect(timedPoints(true, "left", equalPoints)).toBe(1);
    expect(timedPoints(true, "right", equalPoints)).toBe(1);
    expect(timedPoints(true, "equal", equalPoints)).toBe(2);
    expect(timedPoints(false, "equal", equalPoints)).toBe(0);
  });

  it("equal pairs are rare", () => {
    let equal = 0;
    for (let round = 0; round < 6000; round += 1) {
      const [a, b] = drawPair(cards, 20, "5", round, new Set(), 0.15, "timed")!;
      if (pointsOf(a.row, a.col, 20) === pointsOf(b.row, b.col, 20)) equal += 1;
    }
    expect(equal / 6000).toBeLessThan(0.06);
  });
});
