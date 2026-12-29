import { describe, expect, it } from "vitest";
import { mysteryIndices } from "./boosterMystery";

const pack = (...tiers: number[]) => tiers.map((tier) => ({ tier }));

describe("mysteryIndices", () => {
  it("picks every card at or above the tier limit (lower number = rarer)", () => {
    expect(mysteryIndices(pack(30, 25, 12, 10, 3), 10)).toEqual([3, 4]);
  });
  it("includes the limit itself", () => {
    expect(mysteryIndices(pack(11, 10), 10)).toEqual([1]);
  });
  it("is empty when no card is rare enough, or when switched off", () => {
    expect(mysteryIndices(pack(30, 25, 12, 11, 20), 10)).toEqual([]);
    expect(mysteryIndices(pack(1, 2), 0)).toEqual([]);
  });
  it("handles a pack where everything is special", () => {
    expect(mysteryIndices(pack(5, 4, 3, 2, 1), 10)).toEqual([0, 1, 2, 3, 4]);
  });
  it("never counts a TODO card, even on a board so small that its tier is within the limit", () => {
    const cards = [
      { tier: 6, isTodo: true },
      { tier: 5, isTodo: false },
      { tier: 3 },
    ];
    expect(mysteryIndices(cards, 10)).toEqual([1, 2]);
  });
});
