import { describe, expect, it } from "vitest";
import { gameConfig } from "./gameConfig";
import {
  bestAffordableScore,
  buildMarket,
  marketCardKey,
  remainingBudget,
  rowPrice,
  totalPoints,
  validateMarketConfig,
  type MarketConfig,
} from "./marketLogic";

const defaultMarketConfig = gameConfig.market as unknown as MarketConfig;

function fullGrid(size = 20): string[][] {
  return Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, col) => `C${row}-${col}`),
  );
}

describe("Market pure logic", () => {
  it("is deterministic for the same seed and board", () => {
    const grid = fullGrid();
    expect(buildMarket(grid, "123456", defaultMarketConfig)).toEqual(
      buildMarket(grid, "123456", defaultMarketConfig),
    );
  });

  it("changes with the seed and never duplicates cells", () => {
    const grid = fullGrid();
    const first = buildMarket(grid, "123456", defaultMarketConfig);
    const second = buildMarket(grid, "987654", defaultMarketConfig);
    expect(first).not.toEqual(second);
    const keys = first.rows.flat().map(marketCardKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("uses each configured tier range on a full board", () => {
    const market = buildMarket(fullGrid(), "1", defaultMarketConfig);
    market.rows.forEach((row, marketRow) => {
      const range = defaultMarketConfig.rows[marketRow];
      row.forEach((card) => {
        expect(card.tier).toBeGreaterThanOrEqual(range.tierMin);
        expect(card.tier).toBeLessThanOrEqual(range.tierMax);
      });
    });
  });

  it("widens a sparse row pool and falls back without duplicating cards", () => {
    const grid = [
      ["A", "", "B"],
      ["", "C", ""],
      ["D", "", "E"],
    ];
    const config: MarketConfig = {
      ...defaultMarketConfig,
      cardsPerRow: 2,
      minPoolSize: 3,
      rows: [
        { priceShare: 0.1, tierMin: 1, tierMax: 2 },
        { priceShare: 0.2, tierMin: 4, tierMax: 5 },
      ],
    };
    const market = buildMarket(grid, "42", config);
    expect(market.rows.flat().length).toBe(4);
    expect(new Set(market.rows.flat().map(marketCardKey)).size).toBe(4);
  });

  it("throws a clear error when the board is too small", () => {
    expect(() => buildMarket([["A", ""]], "1", defaultMarketConfig))
      .toThrow("The board needs at least 25 cards");
  });

  it("calculates row prices, budget, and points", () => {
    const market = buildMarket(fullGrid(), "1", defaultMarketConfig);
    expect(rowPrice(defaultMarketConfig, 0)).toBe(100);
    expect(rowPrice(defaultMarketConfig, 4)).toBe(500);
    const selected = new Set([marketCardKey(market.rows[0][0]), marketCardKey(market.rows[1][0])]);
    expect(remainingBudget(market, selected, defaultMarketConfig)).toBe(700);
    expect(totalPoints(market, selected)).toBe(
      market.rows[0][0].points + market.rows[1][0].points,
    );
  });

  it("validates Market configuration", () => {
    expect(validateMarketConfig(defaultMarketConfig, 20)).toEqual([]);
    expect(validateMarketConfig({ ...defaultMarketConfig, startingCurrency: 0 }, 20))
      .toContain("startingCurrency must be positive.");
    expect(validateMarketConfig({ ...defaultMarketConfig, cardsPerRow: 0 }, 20))
      .toContain("cardsPerRow must be a positive integer.");
    expect(validateMarketConfig({ ...defaultMarketConfig, rows: [] }, 20))
      .toContain("Market needs at least one row.");

    const badRows = {
      ...defaultMarketConfig,
      rows: [{ priceShare: 2, tierMin: 40, tierMax: 2 }],
    };
    expect(validateMarketConfig(badRows, 20).length).toBeGreaterThan(0);
  });

  it("matches brute-force knapsack results", () => {
    const market = buildMarket(fullGrid(), "123", defaultMarketConfig);
    const cards = market.rows.flat();
    for (const budget of [0, 100, 300, 600, 1000]) {
      let bruteForce = 0;
      const visit = (index: number, remaining: number, points: number) => {
        if (index === cards.length) {
          bruteForce = Math.max(bruteForce, points);
          return;
        }
        visit(index + 1, remaining, points);
        if (cards[index].price <= remaining) {
          visit(index + 1, remaining - cards[index].price, points + cards[index].points);
        }
      };
      visit(0, budget, 0);
      expect(bestAffordableScore(market, budget)).toBe(bruteForce);
    }
  });

  it("keeps full-board default scores in the expected sanity range", () => {
    const grid = fullGrid();
    for (let seed = 1; seed <= 200; seed += 1) {
      const market = buildMarket(grid, String(seed), defaultMarketConfig);
      const score = bestAffordableScore(market, defaultMarketConfig.startingCurrency);
      expect(score).toBeGreaterThanOrEqual(60);
      expect(score).toBeLessThanOrEqual(85);
    }
  });
});

describe("Market balance", () => {
  const seeds = Array.from({ length: 60 }, (_, index) => `balance-${index}`);
  const markets = seeds.map((seed) => buildMarket(fullGrid(), seed, defaultMarketConfig));
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const best = (rows: number[]) => average(markets.map((market) =>
    bestAffordableScore({ ...market, rows: rows.map((index) => market.rows[index]) }, defaultMarketConfig.startingCurrency)));

  it("does not make the expensive rows the obvious choice", () => {
    const all = best([0, 1, 2, 3, 4]);
    expect(best([3, 4])).toBeLessThan(all - 3);
    expect(best([0, 1, 2])).toBeLessThan(all - 3);
  });

  it("every row holds both bargains and overpriced cards", () => {
    defaultMarketConfig.rows.forEach((_, rowIndex) => {
      const points = markets.flatMap((market) => market.rows[rowIndex].map((card) => card.points));
      expect(Math.max(...points) - Math.min(...points)).toBeGreaterThanOrEqual(6);
    });
  });

  it("cards are drawn evenly across the tiers of a row, not by how crowded a tier is", () => {
    const tiers = markets.flatMap((market) => market.rows[2].map((card) => card.tier));
    const lowEnd = tiers.filter((tier) => tier >= 28).length / tiers.length; // 7 of the 19 tiers in the range
    expect(lowEnd).toBeGreaterThan(0.2);
  });
});
