import { useEffect, useRef, useState } from "react";

type Props = {
  children: React.ReactNode;
  minZoom?: number;
  maxZoom?: number;
  className?: string;
  /** Size the scrollable area to the content (instead of the fixed 960x880 box). */
  autoSize?: boolean;
  /** While this returns true (e.g. a card is being dragged) the wheel scrolls the page instead of zooming. */
  wheelLocked?: () => boolean;
};

export function ZoomPanViewport({ children, minZoom = 0.5, maxZoom = 3, className = "", autoSize = false, wheelLocked }: Props) {
  const wheelLockedRef = useRef(wheelLocked);
  wheelLockedRef.current = wheelLocked;
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [contentSize, setContentSize] = useState({ w: 960, h: 880 });
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef(zoom);
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  zoomRef.current = zoom;

  function setZoomLevel(next: number, pointerX?: number, pointerY?: number) {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const clamped = Math.min(maxZoom, Math.max(minZoom, Number(next.toFixed(2))));
    if (clamped === zoomRef.current) return;
    const rect = viewport.getBoundingClientRect();
    const localX = pointerX === undefined ? rect.width / 2 : pointerX - rect.left;
    const localY = pointerY === undefined ? rect.height / 2 : pointerY - rect.top;
    const contentX = (viewport.scrollLeft + localX - 24) / zoomRef.current;
    const contentY = (viewport.scrollTop + localY - 24) / zoomRef.current;
    setZoom(clamped);
    requestAnimationFrame(() => {
      viewport.scrollLeft = contentX * clamped - localX + 24;
      viewport.scrollTop = contentY * clamped - localY + 24;
    });
  }

  useEffect(() => {
    const inner = innerRef.current;
    if (!autoSize || !inner || typeof ResizeObserver === "undefined") return;
    const measure = () => setContentSize({ w: inner.offsetWidth, h: inner.offsetHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [autoSize]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const wheel = (event: WheelEvent) => {
      if (wheelLockedRef.current?.()) return; // let the browser scroll the page
      event.preventDefault();
      setZoomLevel(zoomRef.current + (event.deltaY < 0 ? 0.25 : -0.25), event.clientX, event.clientY);
    };
    const preventMiddle = (event: MouseEvent) => {
      if (event.button === 1) event.preventDefault();
    };
    viewport.addEventListener("wheel", wheel, { passive: false });
    viewport.addEventListener("auxclick", preventMiddle);
    return () => {
      viewport.removeEventListener("wheel", wheel);
      viewport.removeEventListener("auxclick", preventMiddle);
    };
  }, [minZoom, maxZoom]);

  function middleDown(event: React.MouseEvent<HTMLDivElement>) {
    if (event.button !== 1) return;
    event.preventDefault();
    const viewport = viewportRef.current;
    if (!viewport) return;
    panRef.current = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
    setPanning(true);
  }

  function middleMove(event: React.MouseEvent<HTMLDivElement>) {
    if (!panRef.current || !viewportRef.current) return;
    viewportRef.current.scrollLeft = panRef.current.left - (event.clientX - panRef.current.x);
    viewportRef.current.scrollTop = panRef.current.top - (event.clientY - panRef.current.y);
  }

  function stopPan() {
    panRef.current = null;
    setPanning(false);
  }

  return (
    <div className={`zoom-pan-viewport ${className}`}>
      <div className="zoom-pan-toolbar">
        <button type="button" onClick={() => setZoomLevel(zoomRef.current - 0.25)} aria-label="Zoom out">−</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => setZoomLevel(zoomRef.current + 0.25)} aria-label="Zoom in">+</button>
        <button type="button" onClick={() => { setZoom(1); if (viewportRef.current) { viewportRef.current.scrollLeft = 0; viewportRef.current.scrollTop = 0; } }}>Reset</button>
      </div>
      <div
        ref={viewportRef}
        className={`zoom-pan-content-viewport ${panning ? "dragging" : ""}`}
        onMouseDown={middleDown}
        onMouseMove={middleMove}
        onMouseUp={stopPan}
        onMouseLeave={stopPan}
        onContextMenu={(event) => event.preventDefault()}
      >
        <div className="zoom-pan-scale" style={autoSize ? { width: contentSize.w * zoom + 48, height: contentSize.h * zoom + 48 } : { width: 960 * zoom, height: 880 * zoom }}>
          <div ref={innerRef} className="zoom-pan-scale-inner" style={{ transform: `scale(${zoom})`, transformOrigin: "top left" }}>{children}</div>
        </div>
      </div>
    </div>
  );
}
