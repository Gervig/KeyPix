/** Smoothed contour heatmap of the points on the maze board. Pure maths, drawn by MazeHeatmap.tsx. */

const RAMP = ["#313695", "#4575b4", "#74add1", "#abd9e9", "#e0f3f8", "#ffffbf", "#fee090", "#fdae61", "#f46d43", "#d73027", "#a50026"];

function rampColours(count: number): string[] {
  const channels = RAMP.map((hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]);
  return Array.from({ length: count }, (_, index) => {
    const position = (index / (count - 1)) * (channels.length - 1);
    const from = Math.min(channels.length - 2, Math.floor(position));
    const mix = position - from;
    return "#" + [0, 1, 2].map((channel) => Math.round(channels[from][channel] * (1 - mix) + channels[from + 1][channel] * mix).toString(16).padStart(2, "0")).join("");
  });
}

/**
 * Colour bands from the highest value (first) to the lowest (last): a cold-to-hot scale where the lowest points are deep
 * blue, the middle is pale yellow and the highest points are dark red, so the two ends can not be mistaken for each other.
 */
export const HEATMAP_PALETTE: readonly string[] = rampColours(16).reverse();

export type HeatmapField = { width: number; height: number; values: Float32Array; min: number; max: number };

/**
 * Smooth the card values into a continuous surface. Every pixel is the Gaussian-weighted average of the cards around
 * it, so neighbouring cards blend into each other. `null` cells (no card, the start tile) are skipped and the surface
 * is filled in from their neighbours.
 */
export function smoothField(cells: readonly (number | null)[], columns: number, rows: number, pixelsPerCell = 24, sigma = 0.8): HeatmapField {
  const width = columns * pixelsPerCell;
  const height = rows * pixelsPerCell;
  const values = new Float32Array(width * height);
  const reach = Math.max(1, Math.ceil(sigma * 3));
  let min = Infinity;
  let max = -Infinity;
  for (let py = 0; py < height; py += 1) {
    const y = (py + 0.5) / pixelsPerCell - 0.5; // position in "cell centre" units
    for (let px = 0; px < width; px += 1) {
      const x = (px + 0.5) / pixelsPerCell - 0.5;
      let sum = 0;
      let weights = 0;
      for (let row = Math.max(0, Math.floor(y) - reach); row <= Math.min(rows - 1, Math.ceil(y) + reach); row += 1) {
        for (let column = Math.max(0, Math.floor(x) - reach); column <= Math.min(columns - 1, Math.ceil(x) + reach); column += 1) {
          const value = cells[row * columns + column];
          if (value === null || value === undefined) continue;
          const weight = Math.exp(-((x - column) ** 2 + (y - row) ** 2) / (2 * sigma * sigma));
          sum += weight * value;
          weights += weight;
        }
      }
      const value = weights > 0 ? sum / weights : 0;
      values[py * width + px] = value;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  if (!Number.isFinite(min)) { min = 0; max = 0; }
  return { width, height, values, min, max };
}

/** Which colour band (0 = lowest) a value falls in. Everything is the middle band when the board is flat. */
export function bandOf(value: number, min: number, max: number, bands: number): number {
  if (max <= min) return Math.floor(bands / 2);
  return Math.min(bands - 1, Math.max(0, Math.floor(((value - min) / (max - min)) * bands)));
}

/** The point values at the edges of the colour bands, lowest first (bands + 1 numbers). */
export function bandEdges(min: number, max: number, bands: number): number[] {
  return Array.from({ length: bands + 1 }, (_, index) => min + ((max - min) * index) / bands);
}

/** Paint the field into RGBA pixels: filled bands plus a thin darker line where one band meets the next. */
export function paintHeatmap(field: HeatmapField, palette: readonly string[] = HEATMAP_PALETTE): Uint8ClampedArray {
  const bands = palette.length;
  const rgb = palette.map((hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]);
  const { width, height, values, min, max } = field;
  const bandIndex = new Uint8Array(width * height);
  for (let index = 0; index < values.length; index += 1) bandIndex[index] = bandOf(values[index], min, max, bands);
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const band = bandIndex[index];
      const edge = (x + 1 < width && bandIndex[index + 1] !== band) || (y + 1 < height && bandIndex[index + width] !== band);
      // Highest values use the first palette colour, so flip the band number.
      const [r, g, b] = rgb[bands - 1 - band];
      const shade = edge ? 0.72 : 1;
      pixels[index * 4] = r * shade;
      pixels[index * 4 + 1] = g * shade;
      pixels[index * 4 + 2] = b * shade;
      pixels[index * 4 + 3] = 255;
    }
  }
  return pixels;
}
