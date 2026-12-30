import { describe, expect, it } from "vitest";
import { bandEdges, bandOf, HEATMAP_PALETTE, paintHeatmap, smoothField } from "./heatmapMath";

describe("smoothField", () => {
  it("blends neighbouring cards instead of showing hard squares", () => {
    const field = smoothField([0, 10], 2, 1, 20, 0.8);
    expect(field.width).toBe(40);
    const row = (x: number) => field.values[x];
    expect(row(0)).toBeLessThan(row(20));
    expect(row(39)).toBeGreaterThan(row(20));
    // the transition between the two cards is gradual
    const steps = Array.from({ length: 39 }, (_, x) => Math.abs(row(x + 1) - row(x)));
    expect(Math.max(...steps)).toBeLessThan(1);
  });

  it("stays inside the range of the card values", () => {
    const field = smoothField([5, 30, 12, 8], 2, 2, 10);
    expect(field.min).toBeGreaterThanOrEqual(5);
    expect(field.max).toBeLessThanOrEqual(30);
  });

  it("fills in cells without a value from their neighbours", () => {
    const field = smoothField([10, null, 10], 3, 1, 10);
    expect(field.values[15]).toBeCloseTo(10, 5);
    expect(field.min).toBeCloseTo(10, 5);
  });

  it("handles a board with no values", () => {
    expect(smoothField([null, null], 2, 1, 4).max).toBe(0);
  });
});

describe("bands", () => {
  it("places values in equal-width bands", () => {
    expect(bandOf(0, 0, 16, 16)).toBe(0);
    expect(bandOf(16, 0, 16, 16)).toBe(15);
    expect(bandOf(8.5, 0, 16, 16)).toBe(8);
    expect(bandOf(3, 3, 3, 16)).toBe(8);
  });

  it("lists band edges from lowest to highest", () => {
    expect(bandEdges(10, 30, 4)).toEqual([10, 15, 20, 25, 30]);
  });

  it("paints the highest band with the first palette colour", () => {
    const field = smoothField([1, 1, 1, 40], 2, 2, 8, 0.4);
    const pixels = paintHeatmap(field);
    const top = field.values.indexOf(Math.max(...field.values));
    const hex = HEATMAP_PALETTE[0];
    expect([pixels[top * 4], pixels[top * 4 + 1], pixels[top * 4 + 2]]).toEqual([parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]);
  });
});
