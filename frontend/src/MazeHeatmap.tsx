import { useEffect, useMemo, useRef } from "react";
import { bandEdges, HEATMAP_PALETTE, paintHeatmap, smoothField } from "./heatmapMath";

/** Smoothed contour heatmap laid over the maze board, with a colour bar. `cells` holds each card's points (null = none). */
export function MazeHeatmap({ cells, columns, rows }: { cells: readonly (number | null)[]; columns: number; rows: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const field = useMemo(() => smoothField(cells, columns, rows), [cells, columns, rows]);
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    canvas.width = field.width;
    canvas.height = field.height;
    context.putImageData(new ImageData(paintHeatmap(field) as Uint8ClampedArray<ArrayBuffer>, field.width, field.height), 0, 0);
  }, [field]);
  const edges = bandEdges(field.min, field.max, HEATMAP_PALETTE.length);
  const ticks = [0, 4, 8, 12, 16].map((index) => ({ index, label: Math.round(edges[index]) }));
  return <div className="maze-heatmap" aria-label="Points heatmap" role="img">
    <canvas ref={canvasRef} className="maze-heatmap-canvas" />
    {/* The cards' own point badges sit under the heatmap, so the numbers are repeated on top of it */}
    <div className="maze-heatmap-labels" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>
      {cells.map((value, index) => <span key={index}>{value === null ? "" : <b>{value}</b>}</span>)}
    </div>
    <div className="maze-heatmap-legend" aria-hidden="true">
      <div className="maze-heatmap-bar">{HEATMAP_PALETTE.map((colour) => <i key={colour} style={{ background: colour }} />)}</div>
      <div className="maze-heatmap-ticks">{ticks.map((tick) => <span key={tick.index} style={{ bottom: `${(tick.index / HEATMAP_PALETTE.length) * 100}%` }}>{tick.label}</span>)}</div>
    </div>
  </div>;
}
