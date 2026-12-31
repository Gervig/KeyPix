import { useEffect, useRef, type ReactNode } from "react";
import { bandEdges, HEATMAP_PALETTE, paintHeatmap, type HeatmapField } from "./heatmapMath";

/** Smoothed contour heatmap laid over the maze board. `cells` holds each card's points (null = none). */
export function MazeHeatmap({ field, cells, columns, rows, opacity, renderPin }: { field: HeatmapField; cells: readonly (number | null)[]; columns: number; rows: number; opacity: number; renderPin?: (index: number) => ReactNode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    canvas.width = field.width;
    canvas.height = field.height;
    context.putImageData(new ImageData(paintHeatmap(field) as Uint8ClampedArray<ArrayBuffer>, field.width, field.height), 0, 0);
  }, [field]);
  return <div className="maze-heatmap" aria-label="Points heatmap" role="img">
    <canvas ref={canvasRef} className="maze-heatmap-canvas" style={{ opacity }} />
    {/* The cards' own point badges and pins sit under the heatmap, so they are repeated on top of it */}
    <div className="maze-heatmap-labels" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>
      {cells.map((value, index) => <span key={index}>{renderPin?.(index)}{value === null ? "" : <b>{value}</b>}</span>)}
    </div>
  </div>;
}

/** Colour bar for the heatmap, lowest points on the left. It lives outside the board. */
export function MazeHeatmapLegend({ field }: { field: { min: number; max: number } }) {
  const edges = bandEdges(field.min, field.max, HEATMAP_PALETTE.length);
  const ticks = [0, 4, 8, 12, 16].map((index) => ({ index, label: Math.round(edges[index]) }));
  return <div className="maze-heatmap-legend" aria-label="Heatmap colour scale (points)">
    <div className="maze-heatmap-bar">{[...HEATMAP_PALETTE].reverse().map((colour) => <i key={colour} style={{ background: colour }} />)}</div>
    <div className="maze-heatmap-ticks">{ticks.map((tick) => <span key={tick.index} style={{ left: `${(tick.index / HEATMAP_PALETTE.length) * 100}%` }}>{tick.label}</span>)}</div>
  </div>;
}
