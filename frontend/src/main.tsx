import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

type ImageCrop = { x: number; y: number; width: number; height: number };
type ImageResult = { image_url: string; thumbnail_url?: string; title?: string; crop?: ImageCrop; manual?: boolean };
type BoardData = { grid: string[][]; todos: string[] };
type Result = { provider: string; title?: string; image_url?: string; thumbnail_url?: string; source_url?: string; local_path?: string };
type Comparison = { provider: string; results: Result[]; error?: string };
const API = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";
// The API returns saved files as relative "/uploads/..." paths; the browser must load them from the API origin.
const assetUrl = (url?: string | null) => (url && url.startsWith("/") ? `${API}${url}` : url || undefined);
const inFlightRequests = new Map<string, Promise<unknown>>();

function fetchJson<T>(key: string, input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const existing = inFlightRequests.get(key);
  if (existing) return existing as Promise<T>;
  const request = fetch(input, init).then((response) => {
    if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
    return response.json() as Promise<T>;
  });
  inFlightRequests.set(key, request);
  request.finally(() => {
    if (inFlightRequests.get(key) === request) inFlightRequests.delete(key);
  }).catch(() => undefined);
  return request;
}

function App() {
  const [page, setPage] = useState<"board" | "compare">("board");
  return <main>
    <header><button className="brand" onClick={() => setPage("board")}><span className="mark">K</span><span className="wordmark">KeyPix</span></button><nav><button className={page === "board" ? "active" : ""} onClick={() => setPage("board")}>Grid board</button><button className={page === "compare" ? "active" : ""} onClick={() => setPage("compare")}>Search lab</button></nav></header>
    {page === "board" ? <Board /> : <Comparison />}
  </main>;
}

function Board() {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [modalName, setModalName] = useState<string | null>(null);
  const [randomCount, setRandomCount] = useState(12);
  const [selected, setSelected] = useState<number[]>([]);
  const [todoSelected, setTodoSelected] = useState<number[]>([]);
  const [boardFullscreen, setBoardFullscreen] = useState(false);
  const [newTodo, setNewTodo] = useState("");
  const [loading, setLoading] = useState(true);
  const boardRequest = useRef(0);
  const imageRequest = useRef(0);
  const todos = useMemo(() => {
    const saved = localStorage.getItem("keypix-todos");
    return board ? [...board.todos, ...(saved ? JSON.parse(saved) : [])] : [];
  }, [board]);

  useEffect(() => {
    const requestId = ++boardRequest.current;
    let active = true;
    fetchJson<BoardData>("board", `${API}/api/v1/board`)
      .then((data) => {
        if (active && requestId === boardRequest.current) setBoard(data);
      })
      .catch(() => {
        if (active && requestId === boardRequest.current) setLoading(false);
      });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!board) return;
    const requestId = ++imageRequest.current;
    let active = true;
    const queries = [...board.grid.flat(), ...todos].filter(Boolean);
    const body = JSON.stringify({ queries });
    fetchJson<{ results?: Record<string, ImageResult | null> }>(
      `images:${body}`,
      `${API}/api/v1/images`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body },
    )
      .then((response) => {
        if (!active || requestId !== imageRequest.current) return;
        setImages((current) => {
          const next = { ...current };
          let changed = false;
          Object.entries(response.results || {}).forEach(([name, image]) => {
            if (JSON.stringify(next[name]) !== JSON.stringify(image)) {
              next[name] = image;
              changed = true;
            }
          });
          return changed ? next : current;
        });
      })
      .catch(() => undefined)
      .finally(() => {
        if (active && requestId === imageRequest.current) setLoading(false);
      });
    return () => { active = false; };
  }, [board, todos]);

  function choose(count: number, total: number) {
    const indexes = Array.from({ length: total }, (_, index) => index);
    for (let index = indexes.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(Math.random() * (index + 1));
      [indexes[index], indexes[swap]] = [indexes[swap], indexes[index]];
    }
    return indexes.slice(0, Math.min(count, total)).sort((a, b) => a - b);
  }
  function addTodo(event: React.FormEvent) {
    event.preventDefault();
    const value = newTodo.trim();
    if (!value) return;
    const saved = JSON.parse(localStorage.getItem("keypix-todos") || "[]");
    localStorage.setItem("keypix-todos", JSON.stringify([...saved, value]));
    setNewTodo("");
    setBoard((current) => current ? { ...current } : current);
  }
  function diamondRows(grid: string[][]) {
    const size = grid.length;
    const rows: string[][] = [];
    for (let diagonal = 0; diagonal < size; diagonal += 1) {
      const row: string[] = [];
      for (let sourceRow = size - 1; sourceRow >= size - 1 - diagonal; sourceRow -= 1) {
        const sourceColumn = size - 1 - (diagonal - (size - 1 - sourceRow));
        row.push(grid[sourceRow][sourceColumn]);
      }
      rows.push(row);
    }
    for (let diagonal = size - 2; diagonal >= 0; diagonal -= 1) {
      const row: string[] = [];
      for (let sourceRow = size - 1; sourceRow >= size - 1 - diagonal; sourceRow -= 1) {
        const sourceColumn = size - 1 - (diagonal - (size - 1 - sourceRow));
        row.push(grid[sourceRow][sourceColumn]);
      }
      rows.push(row);
    }
    return rows;
  }
  if (!board) return <section className="board-page"><p>{loading ? "Loading board..." : "Could not load the board."}</p></section>;
  const cells = board.grid.flat();
  const mainRows = diamondRows(board.grid);
  const selectedNames = selected.map((index) => cells[index]);
  return <section className="board-page">
    <div className="page-heading"><div><p className="eyebrow">DIAMOND BOARD</p><h1>Pick your <em>next obsession.</em></h1><p className="intro">A {board.grid.length} × {board.grid.length} board seeded from the tier-list workbook. T{board.grid.length} is the top corner.</p></div><div className="controls"><label>Random cells <input type="number" min="1" max={cells.length} value={randomCount} onChange={(event) => setRandomCount(Number(event.target.value))} /></label><button onClick={() => setSelected(choose(randomCount, cells.length))}>Roll selection ↗</button></div></div>
    {selected.length > 0 && <section className="selection-section"><div className="section-heading"><div><p className="eyebrow">RANDOM SELECTION</p><h2>{selected.length} cells copied to their own list.</h2></div><button onClick={() => setSelected(choose(randomCount, cells.length))}>Roll again ↗</button></div><div className="selection-list">{selectedNames.map((name, index) => <div className="selection-item" key={`${name}-${index}`}><span className="selection-number">RANDOM #{index + 1}</span><Cell name={name} image={images[name]} selected onOpen={setModalName} /></div>)}</div></section>}
    <div className="board-label"><span>FULL BOARD · {cells.length} CELLS</span><div className="board-label-actions"><span>TOP CORNER = T{board.grid.length}</span><button type="button" onClick={() => setBoardFullscreen(true)}>Fullscreen board ↗</button></div></div>
    <DiamondGrid rows={mainRows} images={images} highlighted={selectedNames} onOpen={setModalName} />
    <section className="todo-section"><div className="section-heading"><div><p className="eyebrow">YOUR TODO LIST</p><h2>Keep adding to the board.</h2></div><button onClick={() => setTodoSelected(choose(randomCount, todos.length))}>Roll todos ↗</button></div><form className="todo-form" onSubmit={addTodo}><input value={newTodo} onChange={(event) => setNewTodo(event.target.value)} placeholder="Add a new character, project, or idea..." /><button>Add todo</button></form><div className="todo-grid">{todos.map((name, index) => <Cell key={`${name}-${index}`} name={name} image={images[name]} selected={todoSelected.includes(index)} onOpen={setModalName} />)}</div></section>
    {modalName && <ImageModal name={modalName} onClose={() => setModalName(null)} onChanged={(image) => setImages((current) => ({ ...current, [modalName]: image }))} />}
    {boardFullscreen && <BoardFullscreenModal rows={mainRows} images={images} highlighted={selectedNames} onOpen={setModalName} onClose={() => setBoardFullscreen(false)} />}
  </section>;
}

function BoardFullscreenModal({ rows, images, highlighted, onOpen, onClose }: { rows: string[][]; images: Record<string, ImageResult | null>; highlighted: string[]; onOpen: (name: string) => void; onClose: () => void }) {
  const [zoom, setZoom] = useState(1);
  const [dragging, setDragging] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  function setZoomLevel(nextZoom: number, pointerX?: number, pointerY?: number) {
    const viewport = viewportRef.current;
    const clamped = Math.min(3, Math.max(.5, Number(nextZoom.toFixed(2))));
    if (!viewport || clamped === zoomRef.current) return;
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
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setZoomLevel(zoomRef.current + (event.deltaY < 0 ? .25 : -.25), event.clientX, event.clientY);
    };
    const preventMiddleScroll = (event: MouseEvent) => {
      if (event.button === 1) event.preventDefault();
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("auxclick", preventMiddleScroll);
    viewport.addEventListener("contextmenu", preventMiddleScroll);
    return () => {
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("auxclick", preventMiddleScroll);
      viewport.removeEventListener("contextmenu", preventMiddleScroll);
    };
  }, []);

  function startBoardDrag(event: React.MouseEvent<HTMLDivElement>) {
    if (event.button !== 1) return;
    event.preventDefault();
    const viewport = viewportRef.current;
    if (!viewport) return;
    dragRef.current = { x: event.clientX, y: event.clientY, scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop };
    setDragging(true);
  }

  function moveBoardDrag(event: React.MouseEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.scrollLeft = dragRef.current.scrollLeft - (event.clientX - dragRef.current.x);
    viewport.scrollTop = dragRef.current.scrollTop - (event.clientY - dragRef.current.y);
  }

  function stopBoardDrag() {
    dragRef.current = null;
    setDragging(false);
  }

  return <div className="board-fullscreen-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="board-fullscreen" role="dialog" aria-modal="true" aria-label="Fullscreen board">
      <header className="board-fullscreen-header">
        <div><p className="eyebrow">FULL BOARD</p><h2>Diamond view</h2></div>
        <div className="board-zoom-controls">
          <button type="button" onClick={() => setZoomLevel(zoomRef.current - .25)} aria-label="Zoom out">−</button>
          <span>{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoomLevel(zoomRef.current + .25)} aria-label="Zoom in">+</button>
          <button type="button" onClick={() => { setZoom(1); if (viewportRef.current) { viewportRef.current.scrollLeft = 0; viewportRef.current.scrollTop = 0; } }}>Reset</button>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close fullscreen board">×</button>
        </div>
      </header>
      <div
        ref={viewportRef}
        className={`board-fullscreen-viewport ${dragging ? "dragging" : ""}`}
        onMouseDown={startBoardDrag}
        onMouseMove={moveBoardDrag}
        onMouseUp={stopBoardDrag}
        onMouseLeave={stopBoardDrag}
        onContextMenu={(event) => event.preventDefault()}
      >
        <div className="board-fullscreen-scale" style={{ width: 960 * zoom, height: 880 * zoom }}>
          <div className="board-fullscreen-content" style={{ transform: `scale(${zoom})`, transformOrigin: "top left" }}>
            <DiamondGrid rows={rows} images={images} highlighted={highlighted} onOpen={onOpen} />
          </div>
        </div>
      </div>
    </section>
  </div>;
}

function DiamondGrid({ rows, images, highlighted, onOpen }: { rows: string[][]; images: Record<string, ImageResult | null>; highlighted: string[]; onOpen: (name: string) => void }) {
  let cellIndex = 0;
  return <div className="diamond-stage"><div className="diamond-grid">{rows.map((row, rowIndex) => <div className="diamond-row" key={rowIndex}>{row.map((name) => { const index = cellIndex; cellIndex += 1; return <Cell key={`${name}-${index}`} name={name} image={images[name]} selected={Boolean(name) && highlighted.includes(name)} onOpen={onOpen} />; })}</div>)}</div></div>;
}

function Cell({ name, image, selected, onOpen }: { name: string; image?: ImageResult | null; selected: boolean; onOpen: (name: string) => void }) {
  const source = assetUrl(image?.thumbnail_url || image?.image_url);
  // A full-frame crop means "already cropped" and must not be zoomed again.
  const crop = image?.crop && (image.crop.width < 0.999 || image.crop.height < 0.999) ? image.crop : undefined;
  const zoom = crop ? 1 + ((crop.width + crop.height) / 2) * 0.35 : 1;
  const position = crop ? `${(crop.x + crop.width / 2) * 100}% ${(crop.y + crop.height / 2) * 100}%` : "50% 50%";
  return <button type="button" className={`cell ${selected ? "selected" : ""}`} title={`Open ${name}`} onClick={() => onOpen(name)}>
    {source ? <RemoteImage source={source} alt="" className="cell-image" style={{ objectPosition: position, transform: `scale(${zoom})` }} /> : <div className="image-placeholder">{image === null ? "No image" : "Loading image"}</div>}
    <span>{name}</span>{selected && <b>★</b>}
  </button>;
}

function RemoteImage({ source, alt, className, style, onLoad, onError, onDimensions }: { source: string; alt: string; className: string; style?: React.CSSProperties; onLoad?: (naturalWidth: number, naturalHeight: number) => void; onError?: () => void; onDimensions?: (naturalWidth: number, naturalHeight: number) => void }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [source]);
  if (failed) return <div className={`${className} image-fallback`} role="img" aria-label="Image unavailable">Image unavailable</div>;
  return <img
    className={className}
    src={source}
    alt={alt}
    draggable={false}
    loading="lazy"
    onLoad={(event) => {
      const image = event.currentTarget;
      onLoad?.(image.naturalWidth, image.naturalHeight);
      onDimensions?.(image.naturalWidth, image.naturalHeight);
    }}
    onError={() => { setFailed(true); onError?.(); }}
    style={style}
  />;
}

function ImageModal({ name, onClose, onChanged }: { name: string; onClose: () => void; onChanged: (image: ImageResult) => void }) {
  type Options = { active: ImageResult | null; results: Result[] };
  const [options, setOptions] = useState<Options>({ active: null, results: [] });
  const [index, setIndex] = useState(0);
  const [showGrid, setShowGrid] = useState(false);
  const [preloadedSources, setPreloadedSources] = useState<Set<string>>(new Set());
  const [manualUrl, setManualUrl] = useState("");
  const [cropEnabled, setCropEnabled] = useState(false);
  const [crop, setCrop] = useState<ImageCrop>({ x: 0.2, y: 0.2, width: 0.6, height: 0.6 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragStart, setDragStart] = useState<{ pointerX: number; pointerY: number; panX: number; panY: number } | null>(null);
  const [cropSize, setCropSize] = useState(300);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [previewLoading, setPreviewLoading] = useState(true);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [saveStatus, setSaveStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const result = options.results[index];
  let preview = result?.local_path
    ? `${API}/comparison-files/${result.local_path.replace(/^\/+/, "")}`
    : result?.image_url || result?.thumbnail_url || options.active?.image_url;
  if (preview?.startsWith("/")) preview = `${API}${preview}`;

  const gridResults = useMemo(() => {
    const combined: Result[] = [];
    if (options.active?.image_url || options.active?.thumbnail_url) {
      combined.push({
        provider: "active",
        title: options.active.title,
        image_url: options.active.image_url,
        thumbnail_url: options.active.thumbnail_url,
      });
    }
    options.results.forEach((result) => {
      const source = result.local_path
        ? `${API}/comparison-files/${result.local_path.replace(/^\/+/, "")}`
        : result.image_url || result.thumbnail_url;
      const duplicate = combined.some((item) => {
        const itemSource = item.local_path
          ? `${API}/comparison-files/${item.local_path.replace(/^\/+/, "")}`
          : item.image_url || item.thumbnail_url;
        return itemSource === source;
      });
      if (!duplicate) combined.push(result);
    });
    return combined;
  }, [options]);

  useEffect(() => {
    if (!gridResults.length) return;
    let cancelled = false;
    const timers: number[] = [];

    gridResults.slice(1).forEach((result, offset) => {
      const source = result.local_path
        ? `${API}/comparison-files/${result.local_path.replace(/^\/+/, "")}`
        : result.image_url || result.thumbnail_url;
      if (!source) return;
      const timer = window.setTimeout(() => {
        if (cancelled) return;
        const image = new Image();
        image.onload = image.onerror = () => {
          if (cancelled) return;
          setPreloadedSources((current) => {
            const next = new Set(current);
            next.add(source);
            return next;
          });
        };
        image.src = source.startsWith("/") ? `${API}${source}` : source;
      }, (offset + 1) * 90);
      timers.push(timer);
    });

    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [gridResults]);

  useEffect(() => {
    fetchJson<Options>(`options:${name}`, `${API}/api/v1/images/options?q=${encodeURIComponent(name)}&limit=20`)
      .then((data) => {
        setOptions(data);
        setPan({ x: 0, y: 0 });
        setNaturalSize(null);
        setPreviewLoading(Boolean(
          data.active
          || data.results.some((result) => result.image_url || result.thumbnail_url || result.local_path)
        ));
        if (data.active?.crop) setCrop(data.active.crop);
        const activeIndex = data.results.findIndex((result) =>
          result.image_url === data.active?.image_url
          || result.thumbnail_url === data.active?.image_url
        );
        setIndex(activeIndex >= 0 ? activeIndex : 0);
      })
      .catch(() => {
        setOptions({ active: null, results: [] });
        setPreviewLoading(false);
      });
  }, [name]);

  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const updateSize = () => {
      setCropSize(Math.min(workspace.clientWidth, workspace.clientHeight) * 0.6);
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(workspace);
    return () => observer.disconnect();
  }, [cropEnabled, preview]);


  function zoomBounds() {
    const workspace = workspaceRef.current;
    if (!cropEnabled || !naturalSize || !workspace) return { min: 0.25, max: 4 };
    const baseScale = Math.min(workspace.clientWidth / naturalSize.width, workspace.clientHeight / naturalSize.height);
    // The crop box must never be larger than the image's shorter side.
    const min = Math.max(0.25, cropSize / (baseScale * Math.min(naturalSize.width, naturalSize.height)));
    return { min, max: Math.max(4, min) };
  }

  function clampView(nextPan: { x: number; y: number }, nextZoom: number) {
    const workspace = workspaceRef.current;
    const bounds = zoomBounds();
    const clampedZoom = Math.min(bounds.max, Math.max(bounds.min, nextZoom));
    if (!cropEnabled || !naturalSize || !workspace) return { pan: nextPan, zoom: clampedZoom };
    const baseScale = Math.min(workspace.clientWidth / naturalSize.width, workspace.clientHeight / naturalSize.height);
    const scale = baseScale * clampedZoom;
    // Keep the crop box fully inside the image so what is saved is exactly what is outlined.
    const maxX = Math.max(0, (naturalSize.width * scale - cropSize) / 2);
    const maxY = Math.max(0, (naturalSize.height * scale - cropSize) / 2);
    return { pan: { x: Math.min(maxX, Math.max(-maxX, nextPan.x)), y: Math.min(maxY, Math.max(-maxY, nextPan.y)) }, zoom: clampedZoom };
  }

  function applyZoom(nextZoom: number) {
    const next = clampView(pan, nextZoom);
    setZoom(Number(next.zoom.toFixed(3)));
    setPan(next.pan);
  }

  function toggleCrop() {
    setCropEnabled((current) => !current);
    setDragStart(null);
    setPan({ x: 0, y: 0 });
    setZoom(1);
  }

  // React attaches wheel listeners as passive, so preventDefault() there is ignored (and the modal scrolls).
  const nudgeZoomRef = useRef<(delta: number) => void>(() => undefined);
  nudgeZoomRef.current = (delta) => applyZoom(zoom + delta);
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      nudgeZoomRef.current(event.deltaY > 0 ? -0.1 : 0.1);
    };
    workspace.addEventListener("wheel", onWheel, { passive: false });
    return () => workspace.removeEventListener("wheel", onWheel);
  }, [preview]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const next = clampView(pan, zoom);
    if (next.zoom !== zoom) setZoom(next.zoom);
    if (next.pan.x !== pan.x || next.pan.y !== pan.y) setPan(next.pan);
  }, [naturalSize, cropSize, cropEnabled]);

  async function chooseResult(nextIndex: number) {
    const next = options.results[nextIndex];
    if (!next) return;
    const imageUrl = next.image_url || next.thumbnail_url;
    if (!imageUrl) return;
    setIndex(nextIndex);
    setPan({ x: 0, y: 0 });
    setNaturalSize(null);
    setPreviewLoading(true);
    setSaveStatus("");
    await fetch(`${API}/api/v1/images/select`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: name, image_url: imageUrl, thumbnail_url: next.thumbnail_url || imageUrl, title: next.title }),
    }).then((response) => {
      if (!response.ok) throw new Error("Could not select image");
      onChanged({ image_url: imageUrl, thumbnail_url: next.thumbnail_url || imageUrl, title: next.title, crop });
    }).catch(() => undefined);
  }

  async function saveManualUrl() {
    const value = manualUrl.trim();
    if (!value) return;
    setPreviewLoading(true);
    const response = await fetch(`${API}/api/v1/images/manual`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: name, image_url: value }),
    });
    if (!response.ok) {
      setPreviewLoading(false);
      return;
    }
    setOptions((current) => ({
      active: { image_url: value, thumbnail_url: value, manual: true, crop },
      results: [{ provider: "manual", title: "Manual image", image_url: value, thumbnail_url: value }, ...current.results.filter((item) => item.image_url !== value)],
    }));
    setIndex(0);
    onChanged({ image_url: value, thumbnail_url: value, manual: true, crop });
  }

  async function uploadFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || "");
      const base64 = dataUrl.includes(",") ? dataUrl.split(",", 2)[1] : "";
      setPreviewLoading(true);
      const response = await fetch(`${API}/api/v1/images/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: name, filename: file.name, content_base64: base64 }),
      });
      if (!response.ok) {
        setPreviewLoading(false);
        return;
      }
      const saved = await response.json();
      const value = saved.image_url;
      const absolute = `${API}${value}?v=${Date.now()}`;
      setOptions((current) => ({
        active: { image_url: value, thumbnail_url: value, manual: true, crop },
        results: [{ provider: "manual", title: file.name, image_url: value, thumbnail_url: value }, ...current.results.filter((item) => item.image_url !== value)],
      }));
      setIndex(0);
      onChanged({ image_url: absolute, thumbnail_url: absolute, manual: true, crop });
    };
    reader.readAsDataURL(file);
  }

  async function saveCrop() {
    const imageUrl = preview?.startsWith(API) ? preview.slice(API.length) : preview;
    if (!imageUrl) return;
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const rect = workspace.getBoundingClientRect();
    const minDimension = Math.min(rect.width, rect.height);
    const visualSize = Math.min(cropSize, minDimension);
    const width = Math.min(1, visualSize / (minDimension * zoom));
    const height = width;
    const x = Math.min(1 - width, Math.max(0, 0.5 - pan.x / (minDimension * zoom) - width / 2));
    const y = Math.min(1 - height, Math.max(0, 0.5 - pan.y / (minDimension * zoom) - height / 2));
    const savedCrop = { x, y, width, height };
    await fetch(`${API}/api/v1/images/crop`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: name, image_url: imageUrl, crop: savedCrop }),
    });
    setCrop(savedCrop);
    onChanged({ image_url: options.active?.image_url || imageUrl, thumbnail_url: options.active?.thumbnail_url || imageUrl, crop: savedCrop });
  }

  async function saveImage() {
    if (!preview || saving) return;
    setSaveStatus("");
    const imageUrl = preview.startsWith(API) ? preview.slice(API.length) : preview;
    let cropRect: ImageCrop | undefined;
    if (cropEnabled) {
      const workspace = workspaceRef.current;
      if (!workspace || !naturalSize) { setSaveStatus("Image is still loading"); return; }
      // Same geometry that draws the box: screen px per source px, then the box mapped back to source px.
      const baseScale = Math.min(workspace.clientWidth / naturalSize.width, workspace.clientHeight / naturalSize.height);
      const scale = baseScale * zoom;
      const side = cropSize / scale;
      cropRect = {
        x: (naturalSize.width / 2 - pan.x / scale - side / 2) / naturalSize.width,
        y: (naturalSize.height / 2 - pan.y / scale - side / 2) / naturalSize.height,
        width: side / naturalSize.width,
        height: side / naturalSize.height,
      };
    }
    setSaving(true);
    try {
      const response = await fetch(`${API}/api/v1/images/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: name,
          image_url: imageUrl,
          fallback_url: result?.thumbnail_url,
          crop_enabled: cropEnabled,
          crop: cropRect,
        }),
      });
      if (!response.ok) {
        let message = "Could not save image";
        try {
          const error = await response.json();
          if (typeof error.detail === "string") message = error.detail;
        } catch {}
        setSaveStatus(message);
        return;
      }
      const saved = await response.json();
      const absoluteUrl = assetUrl(saved.image_url) as string;
      setOptions((current) => ({
        active: { image_url: absoluteUrl, thumbnail_url: absoluteUrl, manual: true, crop: saved.crop || undefined },
        results: [
          { provider: "manual", title: "Saved image", image_url: absoluteUrl, thumbnail_url: absoluteUrl },
          ...current.results.filter((item) => item.image_url !== absoluteUrl),
        ],
      }));
      setIndex(0);
      setNaturalSize(null);
      setCrop(saved.crop || { x: 0.2, y: 0.2, width: 0.6, height: 0.6 });
      onChanged({ image_url: absoluteUrl, thumbnail_url: absoluteUrl, manual: true, crop: saved.crop || undefined });
      // The preview is now the finished crop: leave crop mode and drop the old pan/zoom.
      setCropEnabled(false);
      setDragStart(null);
      setPan({ x: 0, y: 0 });
      setZoom(1);
      setSaveStatus("New image saved");
    } catch {
      setSaveStatus("Could not save image");
    } finally {
      setSaving(false);
    }
  }

  function startImageDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragStart({
      pointerX: event.clientX,
      pointerY: event.clientY,
      panX: pan.x,
      panY: pan.y,
    });
  }

  function moveImage(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragStart) return;
    setPan(clampView({
      x: dragStart.panX + event.clientX - dragStart.pointerX,
      y: dragStart.panY + event.clientY - dragStart.pointerY,
    }, zoom).pan);
  }

  function stopImageDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragStart(null);
  }

  function cancelCrop() {
    setCropEnabled(false);
    setDragStart(null);
    setPan({ x: 0, y: 0 });
    setZoom(1);
  }

  return <div className="image-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="image-modal" role="dialog" aria-modal="true" aria-label={`Image options for ${name}`}>
      <header className="image-modal-header"><div><p className="eyebrow">IMAGE OPTIONS</p><h2>{name}</h2></div><button type="button" className="modal-close" onClick={onClose} aria-label="Close">×</button></header>
      <div className="image-modal-body">
        <div className="image-modal-preview">
          {showGrid ? <div className="image-options-grid" aria-label="All image options">
            {gridResults.map((gridResult, gridIndex) => {
              const source = gridResult.local_path
                ? `${API}/comparison-files/${gridResult.local_path.replace(/^\/+/, "")}`
                : gridResult.image_url || gridResult.thumbnail_url;
              const absoluteSource = source?.startsWith("/") ? `${API}${source}` : source;
              const selected = gridIndex === 0
                ? Boolean(options.active && (options.active.image_url === gridResult.image_url || options.active.thumbnail_url === gridResult.thumbnail_url))
                : options.results[index]?.image_url === gridResult.image_url || options.results[index]?.thumbnail_url === gridResult.thumbnail_url;
              return <button
                type="button"
                className={`image-option ${selected ? "selected" : ""}`}
                key={`${absoluteSource || "missing"}-${gridIndex}`}
                onClick={() => {
                  if (gridIndex === 0 && options.active) {
                    const activeIndex = options.results.findIndex((item) =>
                      item.image_url === options.active?.image_url
                      || item.thumbnail_url === options.active?.image_url
                    );
                    if (activeIndex >= 0) chooseResult(activeIndex);
                    setShowGrid(false);
                    return;
                  }
                  const resultIndex = options.results.findIndex((item) =>
                    item.image_url === gridResult.image_url
                    || item.thumbnail_url === gridResult.thumbnail_url
                    || item.image_url === gridResult.thumbnail_url
                  );
                  if (resultIndex >= 0) chooseResult(resultIndex);
                  setShowGrid(false);
                }}
                aria-label={`Choose image ${gridIndex + 1}`}
              >
                {absoluteSource
                  ? <RemoteImage source={absoluteSource} alt={gridResult.title || name} className="image-option-image" />
                  : <div className="image-option-image image-fallback">Image unavailable</div>}
                {preloadedSources.has(absoluteSource || "") && <span className="image-option-ready" aria-label="Ready">✓</span>}
              </button>;
            })}
          </div> : preview ? <div
            ref={workspaceRef}
            className={`crop-workspace ${cropEnabled ? "crop-enabled" : ""}`}
            onPointerDown={startImageDrag}
            onPointerMove={moveImage}
            onPointerUp={stopImageDrag}
            onPointerCancel={stopImageDrag}
            onLostPointerCapture={stopImageDrag}
          >
            {previewLoading && <div className="modal-loading" role="status"><span className="loading-spinner" /><span>Loading image...</span></div>}
            <RemoteImage
              key={preview}
              source={preview}
              alt={name}
              className="modal-image"
              style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, opacity: previewLoading ? 0 : 1 }}
              onLoad={() => setPreviewLoading(false)}
              onError={() => setPreviewLoading(false)}
              onDimensions={(width, height) => setNaturalSize({ width, height })}
            />
            {cropEnabled && <div className="crop-box" style={{ width: `${cropSize}px`, height: `${cropSize}px` }} aria-label="Fixed square crop area" />}
          </div> : previewLoading ? <div className="modal-empty"><span className="loading-spinner" /><span>Loading image...</span></div> : <div className="modal-empty">No image available</div>}
          <div className="result-navigation">
            <button type="button" disabled={index <= 0} onClick={() => chooseResult(index - 1)}>← Previous</button>
            <span>{options.results.length ? `${index + 1} / ${options.results.length}` : "0 / 0"}</span>
            <button type="button" disabled={index >= options.results.length - 1} onClick={() => chooseResult(index + 1)}>Next →</button>
          </div>
        </div>
        <aside className="image-modal-actions">
          <button type="button" onClick={saveImage} disabled={saving}>{saving ? "Saving..." : "Save"}</button>
          {saveStatus && <p className={`save-status ${saveStatus === "New image saved" ? "success" : "error"}`} role="status">{saveStatus}</p>}
          <label>Manual image URL<input value={manualUrl} onChange={(event) => setManualUrl(event.target.value)} placeholder="https://..." /></label>
          <button type="button" onClick={saveManualUrl}>Use URL</button>
          <label className="upload-button">Upload image<input type="file" accept="image/*" onChange={(event) => uploadFile(event.target.files?.[0])} /></label>
          <div className="crop-controls"><button type="button" className={cropEnabled ? "active" : ""} onClick={toggleCrop}>Crop</button><label>Zoom<input type="range" min={zoomBounds().min} max={zoomBounds().max} step=".05" value={zoom} onChange={(event) => applyZoom(Number(event.target.value))} /></label></div>
          {cropEnabled && <div className="crop-actions"><button type="button" onClick={() => { setCrop({ x: 0.2, y: 0.2, width: 0.6, height: 0.6 }); setPan({ x: 0, y: 0 }); setZoom(1); }}>Reset</button><button type="button" onClick={cancelCrop}>Cancel</button></div>}
          {gridResults.length > 0 && <button type="button" className="see-all-images" onClick={() => setShowGrid((current) => !current)}>
            {showGrid ? "Back to selected image" : `See all ${gridResults.length} images`}
          </button>}
        </aside>
      </div>
    </section>
  </div>;
}

function Comparison() {
  const [query, setQuery] = useState(""); const [limit, setLimit] = useState(10); const [groups, setGroups] = useState<Comparison[]>([]); const [loading, setLoading] = useState(false);
  const compareRequest = useRef<AbortController | null>(null);
  async function compare(event: React.FormEvent) {
    event.preventDefault(); if (!query.trim()) return;
    compareRequest.current?.abort();
    const controller = new AbortController();
    compareRequest.current = controller;
    setLoading(true); setGroups([]);
    try {
      const response = await fetch(`${API}/api/v1/compare?q=${encodeURIComponent(query)}&limit=${limit}`, { signal: controller.signal });
      if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
      setGroups(await response.json());
    } catch (error) {
      if ((error as DOMException).name !== "AbortError") setGroups([]);
    } finally {
      if (compareRequest.current === controller) setLoading(false);
    }
  }
  return <section className="compare-page"><p className="eyebrow">PROVIDER COMPARISON</p><h1>Search lab <em>side by side.</em></h1><form onSubmit={compare} className="compare-form"><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try “orange cat”..." /><select value={limit} onChange={(event) => setLimit(Number(event.target.value))}>{[5, 10, 20].map((value) => <option key={value}>{value}</option>)}</select><button>{loading ? "Searching..." : "Compare"} →</button></form><div className="comparison">{groups.map((group) => <article className="provider" key={group.provider}><h2>{group.provider}</h2><p>{group.error || `${group.results.length} results`}</p><div className="result-grid">{group.results.map((result, index) => { const source = result.local_path ? `${API}${result.local_path}` : result.thumbnail_url || result.image_url; return source ? <RemoteImage key={index} source={source} alt={result.title || ""} className="comparison-image" /> : <div className="comparison-image image-fallback" key={index}>Image unavailable</div>; })}</div></article>)}</div></section>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
