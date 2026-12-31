import { bandOf, HEATMAP_PALETTE } from "./heatmapMath";

export const TERRAIN_MIN_HEIGHT = 0.25;
export const TERRAIN_MAX_HEIGHT = 2;

/** Min and max of the cards' points (cells without a card are ignored). */
export function terrainRange(cells: readonly (number | null)[]): { min: number; max: number } {
  const values = cells.filter((value): value is number => value !== null);
  if (values.length === 0) return { min: 0, max: 0 };
  return { min: Math.min(...values), max: Math.max(...values) };
}

/** Bar height for a card: the lowest card is a short stub, the highest one the tallest tower. */
export function terrainHeight(value: number, min: number, max: number): number {
  if (max <= min) return (TERRAIN_MIN_HEIGHT + TERRAIN_MAX_HEIGHT) / 2;
  return TERRAIN_MIN_HEIGHT + ((value - min) / (max - min)) * (TERRAIN_MAX_HEIGHT - TERRAIN_MIN_HEIGHT);
}

/** Bar colour from the same cold-to-hot scale the heatmap uses. */
export function terrainColour(value: number, min: number, max: number): string {
  return HEATMAP_PALETTE[HEATMAP_PALETTE.length - 1 - bandOf(value, min, max, HEATMAP_PALETTE.length)];
}

export const TERRAIN_START_HEIGHT = 0.15;

/** Height of the bar at a position: cards by their points, the start tile as a flat marker, nothing for empty slots. */
export function terrainBarTop(cells: readonly (number | null)[], index: number, start: number, min: number, max: number): number | null {
  if (index === start) return TERRAIN_START_HEIGHT;
  const value = cells[index];
  return value === null || value === undefined ? null : terrainHeight(value, min, max);
}
