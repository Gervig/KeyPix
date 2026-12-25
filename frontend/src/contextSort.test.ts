import { describe, expect, it } from "vitest";
import { boardPercent, compareContexts, type ContextSortItem } from "./contextSort";

const items: ContextSortItem[] = [
  { name: "Halo", total: 4, onBoard: 1 },
  { name: "Zelda", total: 10, onBoard: 10 },
  { name: "Doom", total: 10, onBoard: 5 },
  { name: "Sonic", total: 2, onBoard: 0 },
];
const sorted = (key: Parameters<typeof compareContexts>[2], direction: Parameters<typeof compareContexts>[3]) => [...items].sort((a, b) => compareContexts(a, b, key, direction)).map((item) => item.name);

describe("context sorting", () => {
  it("amount: most cards first by default, reversed when flipped, ties by name", () => {
    expect(sorted("amount", "high")).toEqual(["Doom", "Zelda", "Halo", "Sonic"]);
    expect(sorted("amount", "low")).toEqual(["Sonic", "Halo", "Doom", "Zelda"]);
  });
  it("cards on board: most on the board first by default, ties by name", () => {
    expect(sorted("onBoard", "high")).toEqual(["Zelda", "Doom", "Halo", "Sonic"]);
    expect(sorted("onBoard", "low")).toEqual(["Sonic", "Halo", "Doom", "Zelda"]);
  });
  it("percentage: highest share first by default", () => {
    expect(sorted("percentage", "high")).toEqual(["Zelda", "Doom", "Halo", "Sonic"]);
    expect(sorted("percentage", "low")).toEqual(["Sonic", "Halo", "Doom", "Zelda"]);
  });
  it("alphabetical: A to Z by default", () => {
    expect(sorted("alphabetical", "high")).toEqual(["Doom", "Halo", "Sonic", "Zelda"]);
    expect(sorted("alphabetical", "low")).toEqual(["Zelda", "Sonic", "Halo", "Doom"]);
  });
  it("rounds the percentage like the group row", () => {
    expect(boardPercent({ total: 3, onBoard: 1 })).toBe(33);
    expect(boardPercent({ total: 0, onBoard: 0 })).toBe(0);
  });
});
