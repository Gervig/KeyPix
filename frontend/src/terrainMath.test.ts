import { describe, expect, it } from "vitest";
import { HEATMAP_PALETTE } from "./heatmapMath";
import { TERRAIN_MAX_HEIGHT, TERRAIN_MIN_HEIGHT, terrainColour, terrainBarTop, terrainHeight, terrainRange, TERRAIN_START_HEIGHT } from "./terrainMath";

describe("terrain", () => {
  it("finds the range and ignores empty cells", () => {
    expect(terrainRange([null, 12, 30, null, 20])).toEqual({ min: 12, max: 30 });
    expect(terrainRange([null])).toEqual({ min: 0, max: 0 });
  });

  it("makes higher points taller", () => {
    expect(terrainHeight(10, 10, 40)).toBeCloseTo(TERRAIN_MIN_HEIGHT);
    expect(terrainHeight(40, 10, 40)).toBeCloseTo(TERRAIN_MAX_HEIGHT);
    expect(terrainHeight(25, 10, 40)).toBeGreaterThan(terrainHeight(15, 10, 40));
    expect(terrainHeight(5, 5, 5)).toBeGreaterThan(TERRAIN_MIN_HEIGHT);
  });

  it("colours the lowest blue-ish and the highest red-ish, like the heatmap", () => {
    expect(terrainColour(10, 10, 40)).toBe(HEATMAP_PALETTE[HEATMAP_PALETTE.length - 1]);
    expect(terrainColour(40, 10, 40)).toBe(HEATMAP_PALETTE[0]);
  });

  it("gives the start tile a flat marker and empty slots no bar", () => {
    const cells = [20, null, null, 40];
    expect(terrainBarTop(cells, 1, 1, 20, 40)).toBe(TERRAIN_START_HEIGHT);
    expect(terrainBarTop(cells, 2, 1, 20, 40)).toBeNull();
    expect(terrainBarTop(cells, 3, 1, 20, 40)).toBeCloseTo(TERRAIN_MAX_HEIGHT);
  });
});
