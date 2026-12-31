import { renderToStaticMarkup } from "react-dom/server";
import { Fragment, StrictMode, Suspense, lazy, memo, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { gameConfig } from "./gameConfig";
import { composeCardName, useBoard } from "./boardApi";
import { diamondRows as buildDiamondRows, tierHue, tierOf } from "./boardLayout";
import { adjacentComboCells, assignMazeCards, comboColor, comboSize, isComboStep, selectionCount, type ComboMode } from "./mazeLogic";
import { TodoSection } from "./TodoSection";
import { ZoomPanViewport } from "./ZoomPanViewport";
import { EditBoardPage } from "./EditBoardPage";
import { seededRandom } from "./random";
import { Market } from "./Market";
import { Versus } from "./Versus";
import { Fate } from "./Fate";
const Dice = lazy(() => import("./Dice").then((module) => ({ default: module.Dice })));
const MazeTerrain = lazy(() => import("./MazeTerrain").then((module) => ({ default: module.MazeTerrain })));
const BoosterSimulator = lazy(() => import("./BoosterSimulator").then((module) => ({ default: module.BoosterSimulator })));
import { useSpaceKey } from "./useSpaceKey";
import { MazeHeatmap, MazeHeatmapLegend } from "./MazeHeatmap";
import { terrainRange } from "./terrainMath";
import { smoothField } from "./heatmapMath";
import { assetUrl as sharedAssetUrl, GRID_THUMB_SIZE, gridImageSource, preloadThumb, RemoteImage as SharedRemoteImage, ThumbImage, type ImageResult } from "./imageShared";

export type { ImageResult } from "./imageShared";
export const assetUrl = sharedAssetUrl;
export const RemoteImage = SharedRemoteImage;

type ImageCrop = { x: number; y: number; width: number; height: number };
type BoardData = { grid: string[][]; todos: string[]; revision: number };
type Result = { provider: string; title?: string; image_url?: string; thumbnail_url?: string; source_url?: string; local_path?: string };
const API = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";
// The API returns saved files as relative "/uploads/..." paths; the browser must load them from the API origin.
const inFlightRequests = new Map<string, Promise<unknown>>();

export type CardOverride = { name: string; context: string };

// Card names and contexts now live in the shared board (see renameCard in boardApi.ts); the old browser-only
// overrides are moved there once on load, so nothing is read from localStorage any more.
function readCardOverrides(): Record<string, CardOverride> {
  return {};
}

function cardName(fullName: string, overrides: Record<string, CardOverride>) {
  return overrides[fullName]?.name || (fullName.match(/^(.+?)\s*\([^()]*\)\s*$/)?.[1].trim()) || fullName;
}

function fullCardContext(fullName: string, overrides: Record<string, CardOverride>) {
  return fullName;
}

function parentheticalContext(fullName: string, overrides: Record<string, CardOverride>) {
  const overrideContext = overrides[fullName]?.context;
  if (overrideContext) return overrideContext.match(/\(([^()]*)\)\s*$/)?.[1]?.trim() || overrideContext;
  return fullName.match(/\(([^()]*)\)\s*$/)?.[1]?.trim() || "";
}

function cardLabel(fullName: string, overrides: Record<string, CardOverride>) {
  return fullCardContext(fullName, overrides);
}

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
  const hashPage = () => {
    const hash = window.location.hash.slice(1);
    return hash === "games" || hash === "edit" ? hash : "board";
  };
  const [page, setPage] = useState<"board" | "games" | "edit">(hashPage);
  function navigate(next: "board" | "games" | "edit") {
    setPage(next);
    window.location.hash = next;
  }
  useEffect(() => {
    const onHash = () => setPage(hashPage());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return <main>
    <header><button className="brand" onClick={() => navigate("board")}><span className="mark">K</span><span className="wordmark">KeyPix</span></button><nav><button className={page === "board" ? "active" : ""} onClick={() => navigate("board")}>Grid board</button><button className={page === "edit" ? "active" : ""} onClick={() => navigate("edit")}>Edit board</button><button className={page === "games" ? "active" : ""} onClick={() => navigate("games")}>Games</button></nav></header>
    {page === "board" ? <Board /> : page === "edit" ? <EditBoardPage /> : <Games />}
  </main>;
}

function Board() {
  const boardApi = useBoard();
  const board = boardApi.board;
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [modalName, setModalName] = useState<string | null>(null);
  const [cardOverrides, setCardOverrides] = useState<Record<string, CardOverride>>(readCardOverrides);
  const [randomCount, setRandomCount] = useState(12);
  const [selected, setSelected] = useState<number[]>([]);
  const [todoSelected, setTodoSelected] = useState<number[]>([]);
  const [boardFullscreen, setBoardFullscreen] = useState(false);
  const [newTodo, setNewTodo] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [missingManualFilter, setMissingManualFilter] = useState<"all" | "board" | "todo">("all");
  const imageRequest = useRef(0);
  const todos = board?.todos || [];
  useEffect(() => {
    if (!board) return;
    const requestId = ++imageRequest.current;
    let active = true;
    const queries = [...board.grid.flat(), ...todos]
      .filter(Boolean)
      .map((name) => fullCardContext(name, cardOverrides));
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
            const rawNames = [...board.grid.flat(), ...todos].filter((raw) => fullCardContext(raw, cardOverrides) === name);
            rawNames.forEach((raw) => {
              if (JSON.stringify(next[raw]) !== JSON.stringify(image)) {
                next[raw] = image;
                changed = true;
              }
              const displayName = cardName(raw, cardOverrides);
              if (JSON.stringify(next[displayName]) !== JSON.stringify(image)) {
                next[displayName] = image;
                changed = true;
              }
            });
          });
          return changed ? next : current;
        });
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [board, todos, cardOverrides]);

  function choose(count: number, total: number) {
    const indexes = Array.from({ length: total }, (_, index) => index);
    for (let index = indexes.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(Math.random() * (index + 1));
      [indexes[index], indexes[swap]] = [indexes[swap], indexes[index]];
    }
    return indexes.slice(0, Math.min(count, total)).sort((a, b) => a - b);
  }
  async function addTodo(event: React.FormEvent) {
    event.preventDefault();
    const value = newTodo.trim();
    if (!value) return;
    try {
      await boardApi.addTodo(value);
      setNewTodo("");
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not add TODO");
    }
  }
  async function editCard(original: string, name: string, context: string): Promise<string | void> {
    const target = composeCardName(name.trim() || cardName(original, cardOverrides), context);
    if (!target || target === original) return;
    try {
      await boardApi.renameCard(original, target);
      setModalName(target);
    } catch (error) {
      return error instanceof Error ? error.message : "Could not rename the card";
    }
  }
  async function deleteTodo(name: string) {
    if (!window.confirm("Are you sure?")) return;
    try {
      await boardApi.deleteTodo(name);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not delete card");
    }
  }
  function diamondRows(grid: string[][]) {
    const size = grid.length;
    const rows: string[][] = [];
    for (let sum = (size - 1) * 2; sum >= 0; sum -= 1) {
      const row: string[] = [];
      for (let rowIndex = Math.min(size - 1, sum); rowIndex >= Math.max(0, sum - (size - 1)); rowIndex -= 1) {
        const columnIndex = sum - rowIndex;
        if (columnIndex >= 0 && columnIndex < size) row.push(grid[rowIndex][columnIndex]);
      }
      if (row.length) rows.push(row);
    }
    return rows;
  }
  const cells = board?.grid.flat() || [];
  const mainRows = board ? diamondRows(board.grid) : [];
  const selectedNames = selected.map((index) => cells[index]);
  const searchMatches = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [];
    return cells.filter((name) => name.toLowerCase().includes(query)).slice(0, 80);
  }, [cells, searchQuery]);
  const missingManualCards = useMemo(() => {
    const boardNames = new Set(board?.grid.flat().filter(Boolean) || []);
    const todoNames = new Set(todos.filter(Boolean));
    const entries = new Map<string, "board" | "todo" | "both">();

    boardNames.forEach((name) => {
      entries.set(name, todoNames.has(name) ? "both" : "board");
    });
    todoNames.forEach((name) => {
      entries.set(name, entries.has(name) ? "both" : "todo");
    });

    return [...entries.entries()]
      .filter(([name, location]) => {
        if (missingManualFilter === "board" && location !== "board" && location !== "both") return false;
        if (missingManualFilter === "todo" && location !== "todo" && location !== "both") return false;
        const image = images[fullCardContext(name, cardOverrides)] || images[name];
        return image?.manual !== true;
      })
      .map(([name]) => name)
      .sort((a, b) => a.localeCompare(b));
  }, [board, todos, images, cardOverrides, missingManualFilter]);
  if (!board) return <section className="board-page"><p>{boardApi.loading ? "Loading board..." : boardApi.error || "Could not load the board."}</p></section>;
  return <section className="board-page">
    <div className="page-heading"><div><p className="eyebrow">DIAMOND BOARD</p><h1>Pick your <em>next obsession.</em></h1><p className="intro">A {board.grid.length} × {board.grid.length} board seeded from the tier-list workbook. T{board.grid.length} is the top corner.</p></div><div className="controls"><label>Random cells <input type="number" min="1" max={cells.length} value={randomCount} onChange={(event) => setRandomCount(Number(event.target.value))} /></label><button onClick={() => setSelected(choose(randomCount, cells.length))}>Roll selection ↗</button></div></div>
    {selected.length > 0 && <section className="selection-section"><div className="section-heading"><div><p className="eyebrow">RANDOM SELECTION</p><h2>{selected.length} cells copied to their own list.</h2></div><button onClick={() => setSelected(choose(randomCount, cells.length))}>Roll again ↗</button></div><div className="selection-list">{selectedNames.map((fullName, index) => <div className="selection-item" key={`${fullName}-${index}`}><span className="selection-number">RANDOM #{index + 1}</span><Cell name={cardLabel(fullName, cardOverrides)} image={images[fullCardContext(fullName, cardOverrides)] || images[fullName]} selected onOpen={setModalName} openName={fullName} /></div>)}</div></section>}
    <div className="board-label"><span>FULL BOARD · {cells.length} CELLS</span><div className="board-label-actions"><span>TOP CORNER = T{board.grid.length}</span><button type="button" onClick={() => { window.location.hash = "edit"; }}>Edit board ↗</button><button type="button" onClick={() => setBoardFullscreen(true)}>Fullscreen board ↗</button></div></div>
    <DiamondGrid rows={mainRows} images={images} highlighted={selectedNames} overrides={cardOverrides} onOpen={setModalName} />
    <TodoSection
      todos={todos}
      images={images}
      overrides={cardOverrides}
      selected={todoSelected}
      onOpen={(name) => setModalName(name)}
      onAdd={async (name) => { await boardApi.addTodo(name); }}
      onRoll={() => setTodoSelected(choose(randomCount, todos.length))}
      variant="page"
      renderCard={(fullName, index) => {
        const name = cardLabel(fullName, cardOverrides);
        return <Cell key={`${fullName}-${index}`} name={name} image={images[fullCardContext(fullName, cardOverrides)] || images[fullName]} selected={todoSelected.includes(index)} onOpen={setModalName} openName={fullName} />;
      }}
    />
    <section className="name-search-section">
      <div className="section-heading"><div><p className="eyebrow">CARD SEARCH</p><h2>Find a name.</h2></div></div>
      <input
        className="name-search-input"
        value={searchQuery}
        onChange={(event) => setSearchQuery(event.target.value)}
        placeholder="Search partial names..."
        aria-label="Search card names"
      />
      {searchQuery.trim() && <p className="name-search-count">{searchMatches.length} match{searchMatches.length === 1 ? "" : "es"}</p>}
      {searchQuery.trim() && <div className="name-search-grid">
        {searchMatches.map((fullName, index) => <div className="name-search-card" key={`${fullName}-${index}`}><Cell name={cardLabel(fullName, cardOverrides)} image={images[fullCardContext(fullName, cardOverrides)] || images[fullName]} selected={false} onOpen={setModalName} openName={fullName} /></div>)}
      </div>}
    </section>
    <section className="missing-manual-section">
      <div className="section-heading">
        <div>
          <p className="eyebrow">IMAGE AUDIT</p>
          <h2>Cards without manual images.</h2>
        </div>
        <strong className="missing-manual-count">{missingManualCards.length} cards</strong>
      </div>
      <div className="missing-manual-filters" aria-label="Filter cards without manual images">
        <button type="button" className={missingManualFilter === "all" ? "active" : ""} onClick={() => setMissingManualFilter("all")}>All</button>
        <button type="button" className={missingManualFilter === "board" ? "active" : ""} onClick={() => setMissingManualFilter("board")}>Board only</button>
        <button type="button" className={missingManualFilter === "todo" ? "active" : ""} onClick={() => setMissingManualFilter("todo")}>TODO only</button>
      </div>
      {missingManualCards.length === 0
        ? <p className="empty-result">Every card in this filter has a manual image.</p>
        : <div className="name-search-grid missing-manual-grid">
            {missingManualCards.map((fullName) => <div className="name-search-card" key={fullName}>
              <Cell
                name={cardLabel(fullName, cardOverrides)}
                image={images[fullCardContext(fullName, cardOverrides)] || images[fullName]}
                selected={false}
                onOpen={setModalName} openName={fullName}
              />
            </div>)}
          </div>}
    </section>
    {modalName && <ImageModal
      name={cardName(modalName, cardOverrides)}
      context={parentheticalContext(modalName, cardOverrides)}
      isTodo={todos.includes(modalName)}
      onClose={() => setModalName(null)}
      onEdited={(name, context) => editCard(modalName, name, context)}
      onDeleted={() => { deleteTodo(modalName); setModalName(null); }}
      onChanged={(image) => setImages((current) => ({
        ...current,
        [modalName]: image,
        [cardName(modalName, cardOverrides)]: image,
        [fullCardContext(modalName, cardOverrides)]: image,
      }))}
    />}
    {boardFullscreen && <BoardFullscreenModal rows={mainRows} images={images} highlighted={selectedNames} overrides={cardOverrides} onOpen={setModalName} onClose={() => setBoardFullscreen(false)} />}
  </section>;
}

function BoardFullscreenModal({ rows, images, highlighted, overrides, onOpen, onClose }: { rows: string[][]; images: Record<string, ImageResult | null>; highlighted: string[]; overrides: Record<string, CardOverride>; onOpen: (name: string) => void; onClose: () => void }) {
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
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close fullscreen board">×</button>
        </div>
      </header>
      <ZoomPanViewport minZoom={0.5} maxZoom={3} className="board-fullscreen-viewport">
        <DiamondGrid rows={rows} images={images} highlighted={highlighted} overrides={overrides} onOpen={onOpen} />
      </ZoomPanViewport>
    </section>
  </div>;
}

function DiamondGrid({ rows, images, highlighted, overrides = {}, onOpen, renderCell }: { rows: Array<Array<string | { name: string; row: number; col: number }>>; images: Record<string, ImageResult | null>; highlighted: string[]; overrides?: Record<string, CardOverride>; onOpen: (name: string) => void; renderCell?: (name: string, row: number, col: number) => React.ReactNode }) {
  let cellIndex = 0;
  const highlightedSet = useMemo(() => new Set(highlighted), [highlighted]);
  return <div className="diamond-stage"><div className="diamond-grid">{rows.map((row, rowIndex) => <div className="diamond-row" key={rowIndex}>{row.map((fullName) => {
    const structured = typeof fullName === "object";
    const nameValue = structured ? fullName.name : fullName;
    const rowIndexValue = structured ? fullName.row : rowIndex;
    const colIndexValue = structured ? fullName.col : cellIndex;
    if (renderCell) return <Fragment key={`${nameValue}-${rowIndexValue}-${colIndexValue}`}>{renderCell(nameValue, rowIndexValue, colIndexValue)}</Fragment>;
    const index = cellIndex;
    cellIndex += 1;
    const name = cardLabel(nameValue, overrides);
    const context = fullCardContext(nameValue, overrides);
    return <Cell key={`${nameValue}-${index}`} name={name} image={images[context] || images[nameValue] || images[name]} selected={Boolean(nameValue) && highlightedSet.has(nameValue)} onOpen={onOpen} openName={nameValue} />;
  })}</div>)}</div></div>;
}

// `onOpen` must be a stable function (a state setter) and the card is identified by `openName`: a fresh arrow function per
// render would make every one of the ~1000 cells re-render whenever the page does.
const Cell = memo(function Cell({ name, image, selected, onOpen, openName }: { name: string; image?: ImageResult | null; selected: boolean; onOpen: (name: string) => void; openName?: string }) {
  const url = image?.thumbnail_url || image?.image_url;
  // A full-frame crop means "already cropped" and must not be zoomed again.
  const crop = image?.crop && (image.crop.width < 0.999 || image.crop.height < 0.999) ? image.crop : undefined;
  const cropX = crop?.x ?? 0, cropY = crop?.y ?? 0, cropW = crop?.width ?? 1, cropH = crop?.height ?? 1;
  const hasCrop = Boolean(crop);
  const focus = useMemo(() => (hasCrop ? { x: cropX + cropW / 2, y: cropY + cropH / 2 } : undefined), [hasCrop, cropX, cropY, cropW, cropH]);
  const zoom = hasCrop ? 1 + ((cropW + cropH) / 2) * 0.35 : 1;
  // The small copy is already cut around the focus point; the full-size fallback is positioned with object-position.
  const thumbStyle = useMemo(() => ({ objectPosition: "50% 50%", transform: `scale(${zoom})` }), [zoom]);
  const originalStyle = useMemo(() => ({ objectPosition: focus ? `${focus.x * 100}% ${focus.y * 100}%` : "50% 50%", transform: `scale(${zoom})` }), [focus, zoom]);
  return <button type="button" className={`cell ${selected ? "selected" : ""}`} title={`Open ${name}`} onClick={() => onOpen(openName ?? name)}>
    {url ? <ThumbImage url={url} alt="" className="cell-image" style={thumbStyle} originalStyle={originalStyle} focus={focus} /> : <div className="image-placeholder">{image === null ? "No image" : "Loading image"}</div>}
    <span>{name}</span>{selected && <b>★</b>}
  </button>;
});

function TierTag({ tier, hue }: { tier?: number; hue?: number }) {
  if (tier === undefined) return null;
  return <>(<b style={hue === undefined ? undefined : { color: `hsl(${hue} 85% 65%)` }}>T{tier}</b>)</>;
}

export function ImageModal({ name, context, isTodo, locationLabel, availableBoardSlots, onClose, onChanged, onEdited, onDeleted, onSendToTodo, onSendToBoard }: {
  name: string;
  context: string;
  isTodo: boolean;
  locationLabel?: string;
  availableBoardSlots?: Array<{ row: number; col: number; ref: string; tier: number; hue?: number }>;
  onClose: () => void;
  onChanged: (image: ImageResult) => void;
  onEdited: (name: string, context: string) => Promise<string | void> | void;
  onDeleted: () => void;
  onSendToTodo?: () => void;
  onSendToBoard?: (row: number, col: number) => void;
}) {
  type Options = { active: ImageResult | null; results: Result[] };
  const [editedName, setEditedName] = useState(name);
  const [editedContext, setEditedContext] = useState(context);
  const editedFullString = editedContext.trim()
    ? `${editedName.trim()} (${editedContext.trim()})`
    : editedName.trim();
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
  const [tierPickerOpen, setTierPickerOpen] = useState(false);
  const [moveConfirm, setMoveConfirm] = useState<{ kind: "todo" } | { kind: "board"; row: number; col: number; ref: string; tier?: number; hue?: number } | null>(null);
  const boardSlots = availableBoardSlots || [];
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
    fetchJson<Options>(`options:${editedFullString}`, `${API}/api/v1/images/options?q=${encodeURIComponent(editedFullString)}&limit=20`)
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
  }, [editedFullString]);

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
      body: JSON.stringify({ query: editedFullString, image_url: imageUrl, thumbnail_url: next.thumbnail_url || imageUrl, title: next.title }),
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
      body: JSON.stringify({ query: editedFullString, image_url: value }),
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
      try {
        const response = await fetch(`${API}/api/v1/images/upload`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: editedFullString, filename: file.name, content_base64: base64 }),
        });
        if (!response.ok) {
          setPreviewLoading(false);
          if (response.status === 413) {
            setSaveStatus("Image too large. Maximum upload size is 10 MB.");
          } else {
            let message = "Could not upload image";
            try {
              const error = await response.json();
              if (typeof error.detail === "string") message = error.detail;
            } catch {}
            setSaveStatus(message);
          }
          return;
        }
        const saved = await response.json();
        const value = String(saved.image_url || "");
        if (!value) {
          setPreviewLoading(false);
          setSaveStatus("Could not upload image");
          return;
        }
        const absolute = assetUrl(value) as string;
        setOptions((current) => ({
          active: { image_url: absolute, thumbnail_url: absolute, manual: true, crop },
          results: [{ provider: "manual", title: file.name, image_url: absolute, thumbnail_url: absolute }, ...current.results.filter((item) => assetUrl(item.image_url) !== absolute)],
        }));
        setIndex(0);
        setPreviewLoading(false);
        setSaveStatus("Image uploaded");
        onChanged({ image_url: absolute, thumbnail_url: absolute, manual: true, crop });
      } catch {
        setPreviewLoading(false);
        setSaveStatus("Could not upload image");
      }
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
      body: JSON.stringify({ query: editedFullString, image_url: imageUrl, crop: savedCrop }),
    });
    setCrop(savedCrop);
    onChanged({ image_url: options.active?.image_url || imageUrl, thumbnail_url: options.active?.thumbnail_url || imageUrl, crop: savedCrop });
  }

  async function saveImage() {
    if (saving) return;
    setSaveStatus("");
    const nextName = editedName.trim();
    const nextContext = editedContext.trim();
    if (!nextName) {
      setSaveStatus("Card name is required");
      return;
    }
    const renameProblem = await onEdited(nextName, nextContext);
    if (renameProblem) {
      setSaveStatus(renameProblem);
      return;
    }
    if (!preview) {
      setSaveStatus("Changes saved");
      return;
    }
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
          query: editedFullString,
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
      setSaveStatus("Changes saved");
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
    <section className="image-modal" role="dialog" aria-modal="true" aria-label={`Image options for ${editedFullString}`}>
      <header className="image-modal-header"><div><p className="eyebrow">IMAGE OPTIONS</p><h2>{editedFullString}</h2></div><button type="button" className="modal-close" onClick={onClose} aria-label="Close">×</button></header>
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
          <div className="card-details-fields">
            <label>Card name<input type="text" value={editedName} onChange={(event) => setEditedName(event.target.value)} /></label>
            <label>Context<input type="text" value={editedContext} onChange={(event) => setEditedContext(event.target.value)} /></label>
            {locationLabel && <p className="card-location-label">{locationLabel}</p>}
            {onSendToTodo && <button type="button" className="card-move-button" onClick={() => setMoveConfirm({ kind: "todo" })}>Send to TODO</button>}
            {onSendToBoard && (
              <>
                <button
                  type="button"
                  className="card-move-button"
                  disabled={boardSlots.length === 0}
                  onClick={() => setTierPickerOpen((current) => !current)}
                >
                  Send to board
                </button>
                {tierPickerOpen && boardSlots.length > 0 && (
                  <div className="tier-picker" role="dialog" aria-label="Choose a tier">
                    <strong>Which tier?</strong>
                    <div>{boardSlots.map((slot) => (
                      <button
                        type="button"
                        key={`${slot.row}:${slot.col}`}
                        onClick={() => setMoveConfirm({ kind: "board", row: slot.row, col: slot.col, ref: slot.ref, tier: slot.tier, hue: slot.hue })}
                      >
                        {slot.ref} <TierTag tier={slot.tier} hue={slot.hue} />
                      </button>
                    ))}</div>
                  </div>
                )}
              </>
            )}
            {moveConfirm && (
              <div className="move-confirm" role="alertdialog" aria-label="Confirm card move">
                <strong>{moveConfirm.kind === "todo" ? "Send this card to TODO?" : <>Send this card to {moveConfirm.ref} <TierTag tier={moveConfirm.tier} hue={moveConfirm.hue} />?</>}</strong>
                <div>
                  <button type="button" onClick={() => {
                    if (moveConfirm.kind === "todo") onSendToTodo?.();
                    else onSendToBoard?.(moveConfirm.row, moveConfirm.col);
                    setMoveConfirm(null);
                    setTierPickerOpen(false);
                  }}>Confirm</button>
                  <button type="button" onClick={() => setMoveConfirm(null)}>Cancel</button>
                </div>
              </div>
            )}
            {isTodo && <button type="button" className="delete-card-button" onClick={onDeleted}>Delete card</button>}
          </div>
          <button type="button" onClick={saveImage} disabled={saving}>{saving ? "Saving..." : "Save"}</button>
          {saveStatus && <p className={`save-status ${saveStatus === "New image saved" || saveStatus === "Changes saved" ? "success" : "error"}`} role="status">{saveStatus}</p>}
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

type GameMode = "timed" | "turn";
type ComboAttempt = { id: number; indexes: number[]; names: string[]; score: number };

function Games() {
  const [activeGame, setActiveGame] = useState<"combo" | "maze" | "market" | "versus" | "dice" | "fate" | "booster" | null>(null);
  return <section className="games-page">
    {activeGame === "combo"
      ? <ComboPicker onBack={() => setActiveGame(null)} />
      : activeGame === "maze"
      ? <MazeRun onBack={() => setActiveGame(null)} />
      : activeGame === "market"
      ? <Market onBack={() => setActiveGame(null)} />
      : activeGame === "versus"
      ? <Versus onBack={() => setActiveGame(null)} />
      : activeGame === "fate"
      ? <Fate onBack={() => setActiveGame(null)} />
      : activeGame === "dice"
      ? <Suspense fallback={<p className="empty-result" role="status">Loading dice...</p>}><Dice onBack={() => setActiveGame(null)} /></Suspense>
      : activeGame === "booster"
      ? <Suspense fallback={<p className="empty-result" role="status">Loading booster pack simulator...</p>}><BoosterSimulator onBack={() => setActiveGame(null)} /></Suspense>
      : <>
        <p className="eyebrow">KEYPIX ARCADE</p>
        <h1>Pick your <em>game.</em></h1>
        <div className="game-card-grid">
          <button type="button" className="game-card" onClick={() => setActiveGame("combo")}><span className="game-card-number">01</span><h2>Combo picker</h2><p>Find context matches and build the highest score.</p><span className="game-card-action">Play combo picker ↗</span></button>
          <button type="button" className="game-card" onClick={() => setActiveGame("maze")}><span className="game-card-number">02</span><h2>Maze run</h2><p>Plan a 5-move path across the diamond tiers.</p><span className="game-card-action">Play maze run ↗</span></button>
          <button type="button" className="game-card" onClick={() => setActiveGame("market")}><span className="game-card-number">03</span><h2>Market</h2><p>Spend a wallet wisely across five tiers of cards.</p><span className="game-card-action">Play market ↗</span></button>
          <button type="button" className="game-card" onClick={() => setActiveGame("versus")}><span className="game-card-number">04</span><h2>Versus</h2><p>Which card is higher? Equal? Don't lose your lives.</p><span className="game-card-action">Play versus ↗</span></button>
          <button type="button" className="game-card" onClick={() => setActiveGame("dice")}><span className="game-card-number">05</span><h2>Dice</h2><p>Roll a column, a row, then a card. Three rolls to the best score.</p><span className="game-card-action">Play dice ↗</span></button>
          <button type="button" className="game-card" onClick={() => setActiveGame("fate")}><span className="game-card-number">06</span><h2>Choose your fate</h2><p>Kiss, marry, kill: match cards to slots, then see how the tiers would rank them.</p><span className="game-card-action">Play fate ↗</span></button>
          <button type="button" className="game-card" onClick={() => setActiveGame("booster")}><span className="game-card-number">07</span><h2>Booster pack simulator</h2><p>Rip open a foil pack of 3D cards pulled straight from your board.</p><span className="game-card-action">Open packs ↗</span></button>
        </div>
      </>}
  </section>;
}

function cardContext(name: string) {
  const match = name.match(/\(([^()]*)\)/);
  return match?.[1]?.trim().toLowerCase() || name.trim().toLowerCase();
}

type MazeAttempt = { id: number; positions: number[]; score: number };
type MazeHighscore = { seed: string; score: number; fog?: boolean; forgiving?: boolean };
type MazeMode = "balanced" | "random";

const COMBO_MODE_HELP = {
  adjacent: "Adjacent: cards picked directly after each other with the same context make one combo and use one selection.",
  forgiving: "Forgiving: the contexts you choose during an attempt are tracked. Picking a context you already chose earlier in the attempt continues that combo, even if other cards came in between, and uses no extra selection.",
} as const;

function ComboModeSwitch({ value, onChange }: { value: ComboMode; onChange: (mode: ComboMode) => void }) {
  return <div className="combo-mode-switch">
    <span id="combo-mode-label">Combo mode</span>
    <div role="group" aria-labelledby="combo-mode-label">
      {(["adjacent", "forgiving"] as ComboMode[]).map((mode) => (
        <button key={mode} type="button" className={value === mode ? "active" : ""} aria-pressed={value === mode}
          title={COMBO_MODE_HELP[mode]} onClick={() => onChange(mode)}>
          {mode === "adjacent" ? "Adjacent" : "Forgiving"}
        </button>
      ))}
    </div>
    <small>{COMBO_MODE_HELP[value]}</small>
  </div>;
}

type PinTool = "pin" | "edit" | "erase";
const PIN_ICON_PATHS = {
  pin: <><path d="M12 2a6.2 6.2 0 0 0-6.2 6.2c0 4.6 6.2 11.8 6.2 11.8s6.2-7.200 6.2-11.800A6.200 6.200 0 0 0 12 2z" /><circle cx="12" cy="8.200" r="2.300" fill="#111" stroke="none" /></>,
  brush: <><path d="M18.400 2.400a2.100 2.100 0 0 1 3 3L12.300 14.600 9.400 11.700z" /><path d="M8.600 12.500C6 12.500 4.500 14.200 4.500 16.200c0 1.400-.8 2.400-2.100 3 3.500 1.300 8.300.5 9.100-3.200.3-1.400-.8-3.500-2.900-3.500z" /></>,
  eraser: <><path d="M14.800 3.600a1.800 1.800 0 0 1 2.500 0l3.600 3.600a1.800 1.800 0 0 1 0 2.500L11.300 19.400H6.200l-2.600-2.600a1.800 1.800 0 0 1 0-2.500z" /><path d="M8.800 9.600l5.600 5.600" stroke="#111" strokeWidth="1.600" fill="none" /></>,
};
function PinGlyph({ kind, colour, stroke = "none" }: { kind: keyof typeof PIN_ICON_PATHS; colour: string; stroke?: string }) {
  return <svg viewBox="0 0 24 24" fill={colour} stroke={stroke} strokeWidth="1.100" strokeLinejoin="round" aria-hidden="true">{PIN_ICON_PATHS[kind]}</svg>;
}
// Cursor image (32px) with the hotspot at the tip of the pin / brush / eraser.
function pinCursor(tool: PinTool, colour: string) {
  const kind = tool === "pin" ? "pin" : tool === "edit" ? "brush" : "eraser";
  const body = renderToStaticMarkup(<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill={colour} stroke="#111" strokeWidth="1.100" strokeLinejoin="round">{PIN_ICON_PATHS[kind]}</svg>);
  const hotspot = tool === "pin" ? "16 28" : tool === "edit" ? "4 28" : "6 26";
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(body)}") ${hotspot}, crosshair`;
}

function MazeRun({ onBack }: { onBack: () => void }) {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [mazeMode, setMazeMode] = useState<MazeMode | null>(null);
  const [fog, setFog] = useState(false); // Fog of War: only the cards next to your head are visible and you cannot step back.
  const [fogPicking, setFogPicking] = useState(false);
  const [comboMode, setComboMode] = useState<ComboMode>("adjacent"); // how combos are counted, chosen on the mode screens
  const [revealed, setRevealed] = useState<Set<number>>(new Set()); // cards the player has seen in the fog; they stay revealed
  const [seed, setSeed] = useState(() => String(Math.floor(100000 + Math.random() * 900000)));
  const [gridIndexes, setGridIndexes] = useState<number[]>([]);
  const [path, setPath] = useState<number[]>([40]);
  const [usedPositions, setUsedPositions] = useState<Set<number>>(new Set());
  const [attempts, setAttempts] = useState<MazeAttempt[]>([]);
  const [mazeHighscores, setMazeHighscores] = useState<MazeHighscore[]>([]);
  const [mazeComboEffect, setMazeComboEffect] = useState<{ key: number; count: number } | null>(null);
  const [attemptNumber, setAttemptNumber] = useState(1);
  const [ended, setEnded] = useState(false);
  const [mazeRevealAll, setMazeRevealAll] = useState(false); // Fog of War, finished game: show the whole maze
  const pinColours = gameConfig.mazeRun.attemptColors;
  const [pins, setPins] = useState<Map<number, number>>(new Map()); // card position -> index in the attempt colours
  const [pinTool, setPinTool] = useState<PinTool | null>(null);
  const [pinColour, setPinColour] = useState(0);
  const [editColour, setEditColour] = useState(0);
  const [pinsVisible, setPinsVisible] = useState(true);
  const pinToolRef = useRef<PinTool | null>(null);
  pinToolRef.current = pinTool;
  const [mazeHeatmapOpacity, setMazeHeatmapOpacity] = useState(1);
  const [mazeShowHeatmap, setMazeShowHeatmap] = useState(false); // smoothed heatmap of the points, only offered while points are shown
  const [mazeTerrainOpacity, setMazeTerrainOpacity] = useState(1);
  const [mazeShow3d, setMazeShow3d] = useState(false); // isometric 3D bar grid of the points, only offered while points are shown
  const [mazeShowPoints, setMazeShowPoints] = useState(false); // finished game: show every visible card's tier (top left) and points (top right)
  const [mazeShowCombos, setMazeShowCombos] = useState(false); // finished game, Adjacent combo mode: highlight the adjacent combos on the board
  const [mazeFullscreen, setMazeFullscreen] = useState(false);
  const [mazeZoom, setMazeZoom] = useState(1);
  const [mazeDragging, setMazeDragging] = useState(false);
  const [mazePan, setMazePan] = useState({ x: 0, y: 0 });
  const mazeViewportRef = useRef<HTMLDivElement | null>(null);
  const mazeDragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const attemptId = useRef(0);
  const size = gameConfig.mazeRun.gridSize;
  const center = Math.floor(size / 2) * size + Math.floor(size / 2);

  useEffect(() => {
    fetchJson<BoardData>("board", `${API}/api/v1/board`).then(setBoard).catch(() => setBoard(null));
  }, []);

  useEffect(() => {
    if (!mazeFullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (pinToolRef.current) return; // Esc first leaves the pin mode
        setMazeFullscreen(false);
        setMazePan({ x: 0, y: 0 });
        setMazeDragging(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mazeFullscreen, mazePan]);

  useEffect(() => {
    if (!mazeFullscreen) return;
    const onMiddleDown = (event: MouseEvent) => {
      if (event.button !== 1) return;
      event.preventDefault();
      mazeDragRef.current = {
        x: event.clientX,
        y: event.clientY,
        panX: mazePan.x,
        panY: mazePan.y,
      };
      setMazeDragging(true);
    };
    const onMouseMove = (event: MouseEvent) => {
      if (!mazeDragRef.current) return;
      event.preventDefault();
      setMazePan({
        x: mazeDragRef.current.panX + event.clientX - mazeDragRef.current.x,
        y: mazeDragRef.current.panY + event.clientY - mazeDragRef.current.y,
      });
    };
    const onMouseUp = (event: MouseEvent) => {
      if (event.button !== 1) return;
      mazeDragRef.current = null;
      setMazeDragging(false);
    };
    window.addEventListener("mousedown", onMiddleDown, true);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousedown", onMiddleDown, true);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [mazeFullscreen]);

  useEffect(() => {
    const viewport = mazeViewportRef.current;
    if (!mazeFullscreen || !viewport) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setMazeZoom((current) => Math.min(3, Math.max(.5, Number((current + (event.deltaY < 0 ? .25 : -.25)).toFixed(2)))));
    };
    const preventMiddleClick = (event: MouseEvent) => {
      if (event.button === 1) event.preventDefault();
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("auxclick", preventMiddleClick);
    viewport.addEventListener("contextmenu", preventMiddleClick);
    return () => {
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("auxclick", preventMiddleClick);
      viewport.removeEventListener("contextmenu", preventMiddleClick);
    };
  }, [mazeFullscreen]);

  useEffect(() => {
    if (!board) return;
    const queries = board.grid.flat().filter(Boolean);
    fetchJson<{ results?: Record<string, ImageResult | null> }>(
      "maze-images",
      `${API}/api/v1/images`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ queries }) },
    ).then((response) => setImages(response.results || {})).catch(() => undefined);
  }, [board]);

  function mazeCardScore(position: number) {
    if (!board) return 1;
    const gridRow = Math.floor(position / size);
    const gridColumn = position % size;
    const distance = Math.max(Math.abs(gridRow - 4), Math.abs(gridColumn - 4));
    const sourceIndex = gridIndexes[position];
    if (sourceIndex === undefined) return 1;
    const sourceRow = Math.floor(sourceIndex / board.grid.length);
    const sourceColumn = sourceIndex % board.grid.length;
    const tier = (board.grid.length - 1) * 2 - (sourceRow + sourceColumn) + 1;
    return Math.max(1, 40 - tier);
  }

  // Points of every card on the maze board, row by row; the start tile and empty slots have none and are filled in by smoothing.
  const mazeHeatmapCells = useMemo(
    () => {
      if (!mazeShowPoints || !mazeShowHeatmap || !ended || !board) return [];
      const names = board.grid.flat();
      return Array.from({ length: size * size }, (_, position) => (position === center || !(gridIndexes[position] >= 0 && names[gridIndexes[position]]) ? null : mazeCardScore(position)));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mazeShowPoints, mazeShowHeatmap, ended, size, center, gridIndexes, board],
  );

  // With points revealed the pin moves to the top middle of the card so it does not cover the points in the top right.
  const mazePinMark = (position: number, topMiddle: boolean) => <span className={`maze-pin ${topMiddle ? "maze-pin-top" : ""}`}><PinGlyph kind="pin" colour={pinColours[(pins.get(position) ?? 0) % pinColours.length]} stroke="#111" /></span>;
  // The heatmap and the 3D bars both cover the board, so showing one hides the other.
  const toggleMazeHeatmap = () => { setMazeShowHeatmap((current) => !current); setMazeShow3d(false); };
  const toggleMaze3d = () => { setMazeShow3d((current) => !current); setMazeShowHeatmap(false); };

  // Same points for the 3D bar grid (and the names for its hover tooltip)
  const mazeTerrainData = useMemo(
    () => {
      if (!mazeShowPoints || !mazeShow3d || !ended || !board) return null;
      const names = board.grid.flat();
      const labels = Array.from({ length: size * size }, (_, position) => (gridIndexes[position] >= 0 ? names[gridIndexes[position]] || "" : ""));
      const cells = Array.from({ length: size * size }, (_, position) => (position === center || !labels[position] ? null : mazeCardScore(position)));
      // Pictures for the tops of the bars: the server's small square copies, which also allow WebGL to read them
      const tops = labels.map((label) => { const found = images[label]; const source = found?.thumbnail_url || found?.image_url; return gridImageSource(source, GRID_THUMB_SIZE, undefined, true, true).thumb || ""; });
      const originals = labels.map((label) => { const found = images[label]; return found ? assetUrl(found.thumbnail_url || found.image_url) ?? "" : ""; });
      return { cells, labels, tops, originals, range: terrainRange(cells) };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mazeShowPoints, mazeShow3d, ended, size, center, gridIndexes, board, images],
  );
  const mazeHeatmapField = useMemo(() => (mazeHeatmapCells.length > 0 ? smoothField(mazeHeatmapCells, size, size) : null), [mazeHeatmapCells, size]);
  // Opacity slider and colour bar, shown under the heatmap button (side panel and fullscreen toolbar)
  const mazeHeatmapControls = mazeHeatmapField && <div className="maze-heatmap-controls">
    <label className="maze-heatmap-opacity">
      <span>Opacity <b>{Math.round(mazeHeatmapOpacity * 100)}%</b></span>
      <input type="range" min={10} max={100} step={5} value={Math.round(mazeHeatmapOpacity * 100)} onChange={(event) => setMazeHeatmapOpacity(Number(event.target.value) / 100)} aria-label="Heatmap opacity" />
    </label>
    <MazeHeatmapLegend field={mazeHeatmapField} />
  </div>;
  // Colour bar for the 3D view when no heatmap is open to show it
  const mazeTerrainLegend = mazeTerrainData && <div className="maze-heatmap-controls">
    <label className="maze-heatmap-opacity">
      <span>Image opacity <b>{Math.round(mazeTerrainOpacity * 100)}%</b></span>
      <input type="range" min={10} max={100} step={5} value={Math.round(mazeTerrainOpacity * 100)} onChange={(event) => setMazeTerrainOpacity(Number(event.target.value) / 100)} aria-label="3D bar image opacity" />
    </label>
    <MazeHeatmapLegend field={mazeTerrainData.range} />
  </div>;
  // Paths and pins shown on the 3D bars (memoised so the scene is not rebuilt when unrelated state changes)
  const terrainPaths = useMemo(
    () => (mazeShow3d ? attempts.map((attempt, index) => ({ positions: [center, ...attempt.positions], colour: attemptColor(index) })) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mazeShow3d, attempts, center],
  );
  const terrainPins = useMemo(
    () => (mazeShow3d && pinsVisible ? Array.from(pins, ([position, colourIndex]) => ({ position, colour: pinColours[colourIndex % pinColours.length] })) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mazeShow3d, pinsVisible, pins],
  );
  const mazeViewControls = mazeHeatmapControls || mazeTerrainLegend;

  function mazeCardTier(position: number) {
    const sourceIndex = gridIndexes[position];
    if (!board || sourceIndex === undefined || sourceIndex < 0) return null;
    const boardSize = board.grid.length;
    return tierOf(Math.floor(sourceIndex / boardSize), sourceIndex % boardSize, boardSize);
  }

  useEffect(() => {
    if (!board || !mazeMode) return;
    const random = seededRandom(seed);
    const boardSize = board.grid.length;
    const cards = board.grid.flatMap((row, rowIndex) =>
      row.map((name, columnIndex) => name
        ? { id: rowIndex * boardSize + columnIndex, points: Math.max(1, 40 - tierOf(rowIndex, columnIndex, boardSize)) }
        : null)
    ).filter((card): card is { id: number; points: number } => card !== null);
    const slots = Array.from({ length: size * size }, (_, position) => {
      const row = Math.floor(position / size);
      const column = position % size;
      return { position, distance: Math.max(Math.abs(row - 4), Math.abs(column - 4)) };
    }).filter((slot) => slot.position !== center);
    const cardByPosition = assignMazeCards(cards, slots, mazeMode, random, gameConfig.mazeRun.ringOverlap);
    setGridIndexes(Array.from({ length: size * size }, (_, position) => position === center ? -1 : cardByPosition.get(position) ?? -1));
    setPath([center]);
    setRevealed(new Set());
    setUsedPositions(new Set());
    setAttempts([]);
    setAttemptNumber(1);
    setEnded(false);
    setPins(new Map());
  }, [board, seed, mazeMode]);

  useEffect(() => {
    if (!fog) return;
    const head = path[path.length - 1];
    setRevealed((current) => {
      const next = new Set(current);
      for (let position = 0; position < size * size; position += 1) {
        if (position === head || positionIsAdjacent(head, position)) next.add(position);
      }
      return next;
    });
  }, [path, fog]);

  // Esc, or a click anywhere except on a card / the pin buttons, leaves the pin mode.
  useEffect(() => {
    if (!pinTool) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); setPinTool(null); } }; // capture phase: Esc only leaves the pin mode, it does not also close the fullscreen view
    const onDown = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(".maze-card, .maze-pin-toolbar")) return;
      setPinTool(null);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("mousedown", onDown); };
  }, [pinTool]);

  useEffect(() => { if (!ended) { setMazeRevealAll(false); setMazeShowCombos(false); setMazeShowPoints(false); setMazeShowHeatmap(false); setMazeShow3d(false); } }, [ended]);

  function refreshSeed() {
    setSeed(String(Math.floor(100000 + Math.random() * 900000)));
  }

  function attemptColor(index: number) {
    const colors = gameConfig.mazeRun.attemptColors;
    return colors[index % colors.length];
  }

  function startMazeDrag(event: React.MouseEvent<HTMLDivElement>) {
    if (!mazeFullscreen || event.button !== 1) return;
    event.preventDefault();
    mazeDragRef.current = {
      x: event.clientX,
      y: event.clientY,
      panX: mazePan.x,
      panY: mazePan.y,
    };
    setMazeDragging(true);
  }

  function moveMazeDrag(event: React.MouseEvent<HTMLDivElement>) {
    if (!mazeDragRef.current || !mazeFullscreen) return;
    event.preventDefault();
    setMazePan({
      x: mazeDragRef.current.panX + event.clientX - mazeDragRef.current.x,
      y: mazeDragRef.current.panY + event.clientY - mazeDragRef.current.y,
    });
  }

  function stopMazeDrag() {
    mazeDragRef.current = null;
    setMazeDragging(false);
  }

  function positionIsAdjacent(from: number, to: number) {
    const fromRow = Math.floor(from / size);
    const fromColumn = from % size;
    const toRow = Math.floor(to / size);
    const toColumn = to % size;
    return Math.max(Math.abs(fromRow - toRow), Math.abs(fromColumn - toColumn)) === 1;
  }

  // Fog of War shows the start and every card the player has already seen next to a selection; those stay revealed.
  // Load the small card pictures in the background. In the fog the hidden cards have no picture on screen yet, so revealing
  // would load them on the spot; the 3D bars reuse these very same pictures, so they are ready when "Reveal 3D bars" is pressed.
  useEffect(() => {
    if (!board) return;
    const names = board.grid.flat();
    for (let position = 0; position < size * size; position += 1) {
      const sourceIndex = gridIndexes[position];
      const found = sourceIndex >= 0 && position !== center ? images[names[sourceIndex]] : undefined;
      if (!found) continue;
      preloadThumb(found.thumbnail_url || found.image_url, true, true);
    }
  }, [fog, board, gridIndexes, images, size, center]);

  function fogVisible(position: number) {
    if (!fog || position === center) return true;
    if (ended && mazeRevealAll) return true;
    return revealed.has(position) || path.includes(position) || usedPositions.has(position) || positionIsAdjacent(path[path.length - 1], position);
  }

  function toggleTool(tool: PinTool) {
    setPinTool((current) => current === tool ? null : tool);
    setPinsVisible(true);
  }

  function applyPin(position: number) {
    if (!pinTool || position === center || !fogVisible(position)) return;
    setPins((current) => {
      const next = new Map(current);
      if (pinTool === "pin") { if (next.get(position) === pinColour) next.delete(position); else next.set(position, pinColour); } // same colour again toggles the pin off
      else if (pinTool === "edit") { if (next.has(position)) next.set(position, editColour); }
      else next.delete(position);
      return next;
    });
  }

  function pathContexts(nextPath: number[]) {
    const contexts: string[] = [];
    nextPath.slice(1).forEach((position) => {
      const sourceIndex = gridIndexes[position];
      const name = sourceIndex >= 0 ? cells[sourceIndex] : "";
      if (name) contexts.push(cardContext(name));
    });
    return contexts;
  }

  function mazeSelectionCount(nextPath = path) {
    return selectionCount(pathContexts(nextPath), comboMode);
  }

  function mazeComboContextCount(nextPath: number[]) {
    const contexts: string[] = [];
    nextPath.slice(1).forEach((position) => {
      const sourceIndex = gridIndexes[position];
      const name = sourceIndex >= 0 ? cells[sourceIndex] : "";
      if (name) contexts.push(cardContext(name));
    });
    return contexts.length;
  }

  function playMazeComboEffect(count: number) {
    setMazeComboEffect({ key: Date.now(), count });
    window.setTimeout(() => setMazeComboEffect(null), 650);
    try {
      const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;
      const context = new AudioContextClass();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const base = 320 + Math.min(count, 6) * 55;
      oscillator.type = count >= 4 ? "square" : "sine";
      oscillator.frequency.setValueAtTime(base, context.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(base * (1.35 + count * .04), context.currentTime + .12);
      gain.gain.setValueAtTime(.08, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + .18);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + .18);
      oscillator.onended = () => context.close();
    } catch {}
  }

  function selectMazeCard(position: number) {
    if (ended || usedPositions.has(position)) return;
    if (fog && (position === center || path.includes(position))) return; // no stepping back in the fog
    if (position === center) {
      setPath((currentPath) => currentPath.length > 1 ? currentPath.slice(0, -1) : currentPath);
      return;
    }
    const existingIndex = path.indexOf(position);
    if (existingIndex >= 0) {
      setPath((currentPath) => currentPath.length > 1 ? currentPath.slice(0, -1) : currentPath);
      return;
    }
    const current = path[path.length - 1];
    if (!positionIsAdjacent(current, position)) return;
    const nextPath = [...path, position];
    if (mazeSelectionCount(nextPath) > gameConfig.mazeRun.movesPerAttempt) return;
    const nextSource = gridIndexes[position];
    if (nextSource >= 0 && cells[nextSource]) {
      const nextContext = cardContext(cells[nextSource]);
      const earlier = pathContexts(path);
      if (isComboStep(earlier, nextContext, comboMode)) playMazeComboEffect(Math.min(6, comboSize(earlier, nextContext)));
    }
    setPath(nextPath);
  }

  function submitMazeAttempt() {
    if (!mazeCanSubmit) return;
    const cardPositions = path.slice(1);
    const score = cardPositions.reduce((sum, position) => sum + mazeCardScore(position), 0);
    const attempt: MazeAttempt = { id: ++attemptId.current, positions: cardPositions, score };
    const nextAttempts = [...attempts, attempt];
    setAttempts(nextAttempts);
    setUsedPositions((current) => {
      const next = new Set(current);
      cardPositions.forEach((position) => next.add(position));
      return next;
    });
    setPath([center]);
    if (attemptNumber >= gameConfig.mazeRun.attemptsPerSeed) {
      setEnded(true);
      const totalScore = nextAttempts.reduce((sum, attempt) => sum + attempt.score, 0);
      setMazeHighscores((current) => [...current, { seed, score: totalScore, fog, forgiving: comboMode === "forgiving" }].sort((a, b) => b.score - a.score).slice(0, 5));
    }
    else setAttemptNumber((current) => current + 1);
  }

  const cells = board ? board.grid.flat() : [];

  /** Same seed, same board: clear the attempts and start over. */
  function tryAgainMaze() {
    setEnded(false);
    setAttempts([]);
    setAttemptNumber(1);
    setPath([center]);
    setRevealed(new Set());
    setUsedPositions(new Set());
  }

  function newMazeGame() {
    refreshSeed();
    setEnded(false);
    setAttempts([]);
    setAttemptNumber(1);
    setPath([center]);
    setRevealed(new Set());
    setUsedPositions(new Set());
  }

  // Combo reveal: clusters of touching same-context cards among the cards the player may see (all of them after "Reveal maze").
  const canRevealCombos = ended && comboMode === "adjacent";
  const mazeTotalScore = attempts.reduce((sum, attempt) => sum + attempt.score, 0);
  const comboContextAt = gridIndexes.map((sourceIndex, position) => position === center || sourceIndex < 0 || !cells[sourceIndex] ? "" : cardContext(cells[sourceIndex]));
  const comboContextOrder = Array.from(new Set(comboContextAt.filter(Boolean))).sort();
  const revealedCombos = canRevealCombos && mazeShowCombos ? adjacentComboCells(comboContextAt, size, fogVisible) : new Map<number, string>();

  // Space: submit the current attempt while playing, start a new game (new seed) once finished.
  // In the fog there is no undo, so a dead end (no legal card left to step on) may be submitted as it is.
  const fogDeadEnd = fog && !ended && board !== null && !Array.from({ length: size * size }, (_, position) => position).some((position) =>
    position !== center && !usedPositions.has(position) && !path.includes(position)
    && positionIsAdjacent(path[path.length - 1], position)
    && mazeSelectionCount([...path, position]) <= gameConfig.mazeRun.movesPerAttempt);
  // Session highscores: shown beside the results and, in fullscreen, behind the board.
  const mazeHighscoreList = <>
    <p className="eyebrow">SESSION HIGHSCORES</p>
    {mazeHighscores.length === 0
      ? <p className="empty-result">No scores yet.</p>
      : mazeHighscores.map((highscore, index) => <div className="maze-highscore-row" key={`${highscore.seed}-${highscore.score}`}>
          <span>#{index + 1}</span><strong>{highscore.seed}{highscore.fog ? " · fog" : ""}{highscore.forgiving ? " · forgiving" : ""}</strong><b>{highscore.score}</b>
        </div>)}
  </>;

  // Attempts with their cards, led by the running total. Shown below the board and, in fullscreen, behind it.
  const mazeAttemptList = <>
    <div className="maze-attempt-total"><span>{ended ? "Final score" : "Total"}</span><strong>{mazeTotalScore}<small> pts</small></strong><em>Attempt {Math.min(attemptNumber, gameConfig.mazeRun.attemptsPerSeed)} / {gameConfig.mazeRun.attemptsPerSeed}</em></div>
    {attempts.length === 0 ? <p className="empty-result">No attempts yet.</p> : attempts.map((attempt, attemptIndex) => <article className="maze-attempt-row" key={attempt.id} style={{ borderLeftColor: attemptColor(attemptIndex) }}>
      <strong>{attempt.score}</strong>
      <div>{attempt.positions.map((position) => {
        const sourceIndex = gridIndexes[position];
        const name = sourceIndex >= 0 ? cells[sourceIndex] : "";
        const source = assetUrl(images[name]?.thumbnail_url || images[name]?.image_url);
        return <div className="maze-attempt-card" key={position} title={name}>{source ? <RemoteImage source={source} alt={name} className="maze-attempt-card-image" /> : null}</div>;
      })}</div>
    </article>)}
  </>;

  const mazeCanSubmit = (mazeSelectionCount() === gameConfig.mazeRun.movesPerAttempt || fogDeadEnd) && attempts.length < gameConfig.mazeRun.attemptsPerSeed;
  useSpaceKey(
    !board || !mazeMode ? null : ended ? newMazeGame : mazeCanSubmit ? submitMazeAttempt : () => undefined,
    { phase: ended ? "end" : "run", armDelayMs: ended ? 600 : 0 },
  );

  if (!board) return <section className="maze-page"><p>Loading maze...</p></section>;

  if (!mazeMode && fogPicking) return <section className="maze-page">
    <button type="button" className="back-button" onClick={() => setFogPicking(false)}>← Modes</button>
    <p className="eyebrow">MAZE RUN · FOG OF WAR</p>
    <h1>Choose <em>the placement.</em></h1>
    <ComboModeSwitch value={comboMode} onChange={setComboMode} />
    <div className="mode-grid">
      <button type="button" className="mode-card" onClick={() => { setFog(true); setMazeMode("balanced"); }}><span>Tiered</span><h2>Tier placement</h2><p>Higher-point cards are placed farther from the start, hidden in the fog.</p></button>
      <button type="button" className="mode-card" onClick={() => { setFog(true); setMazeMode("random"); }}><span>Random</span><h2>True shuffle</h2><p>Every card is placed randomly across the 9 × 9 board, hidden in the fog.</p></button>
    </div>
  </section>;

  if (!mazeMode) return <section className="maze-page">
    <button type="button" className="back-button" onClick={onBack}>← All games</button>
    <p className="eyebrow">MAZE RUN</p>
    <h1>Choose <em>a mode.</em></h1>
    <ComboModeSwitch value={comboMode} onChange={setComboMode} />
    <div className="mode-grid maze-mode-grid">
      <button type="button" className="mode-card" onClick={() => { setFog(false); setMazeMode("balanced"); }}><span>Balanced</span><h2>Tier placement</h2><p>Higher-point cards are placed farther from the center start.</p></button>
      <button type="button" className="mode-card" onClick={() => { setFog(false); setMazeMode("random"); }}><span>Random</span><h2>True shuffle</h2><p>Every card is placed randomly across the 9 × 9 board.</p></button>
      <button type="button" className="mode-card" onClick={() => setFogPicking(true)}><span>Fog of War</span><h2>Blind run</h2><p>You only see the cards next to your last pick, and you cannot step back. Choose random or tiered placement next.</p></button>
    </div>
  </section>;

  const pinToolbar = <div className="maze-pin-toolbar" role="toolbar" aria-label="Pins">
    <div className="maze-pin-slot">
      <button type="button" className={`maze-pin-btn ${pinTool === "pin" ? "active" : ""}`} aria-pressed={pinTool === "pin"} aria-label="Place pins" title="Place pins" onClick={() => toggleTool("pin")}><PinGlyph kind="pin" colour={pinColours[pinColour]} stroke="#111" /></button>
      {pinTool === "pin" && <button type="button" className="maze-pin-dot" style={{ background: pinColours[pinColour] }} aria-label="Change pin colour" title="Change pin colour" onClick={() => setPinColour((current) => (current + 1) % pinColours.length)} />}
    </div>
    <div className="maze-pin-slot">
      <button type="button" className={`maze-pin-btn ${pinTool === "edit" ? "active" : ""}`} aria-pressed={pinTool === "edit"} aria-label="Recolour pins" title="Recolour pins" onClick={() => toggleTool("edit")}><PinGlyph kind="brush" colour={pinColours[editColour]} stroke="#111" /></button>
      {pinTool === "edit" && <button type="button" className="maze-pin-dot" style={{ background: pinColours[editColour] }} aria-label="Change recolour colour" title="Change recolour colour" onClick={() => setEditColour((current) => (current + 1) % pinColours.length)} />}
    </div>
    <div className="maze-pin-slot">
      <button type="button" className={`maze-pin-btn ${pinTool === "erase" ? "active" : ""}`} aria-pressed={pinTool === "erase"} aria-label="Erase pins" title="Erase pins" onClick={() => toggleTool("erase")}><PinGlyph kind="eraser" colour="#d6f25d" stroke="#111" /></button>
    </div>
    <div className="maze-pin-slot">
      <button type="button" className="maze-pin-btn" aria-pressed={pinsVisible} aria-label={pinsVisible ? "Hide pins" : "Show pins"} title={pinsVisible ? "Hide pins" : "Show pins"} onClick={() => setPinsVisible((current) => !current)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="#d6f25d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3.500-7 10-7 10 7 10 7-3.500 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
          {!pinsVisible && <path d="M3 3l18 18" />}
        </svg>
      </button>
    </div>
    <div className="maze-pin-slot">
      <button type="button" className="maze-pin-btn" disabled={pins.size === 0} aria-label="Delete all pins" title="Delete all pins" onClick={() => setPins(new Map())}>
        <svg viewBox="0 0 24 24" fill="none" stroke="#ff4d4f" strokeWidth="3" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
      </button>
    </div>
  </div>;

  return <section className="maze-page">
    <button type="button" className="back-button" onClick={onBack}>← All games</button>
    {mazeComboEffect && <div key={mazeComboEffect.key} className={`combo-effect combo-effect-${Math.min(mazeComboEffect.count, 6)}`}>COMBO x{mazeComboEffect.count}</div>}
    <div className="maze-heading">
      <div><p className="eyebrow">MAZE RUN{fog ? " · FOG OF WAR" : ""}</p><h1>Choose <em>your path.</em></h1></div>
      <div className="maze-attempt-count"><span>Attempt {attemptNumber} / {gameConfig.mazeRun.attemptsPerSeed}</span><strong>{attempts.reduce((sum, attempt) => sum + attempt.score, 0)} pts</strong></div>
    </div>
    <div className="maze-layout">
      <div className={`maze-board-shell ${mazeFullscreen ? "maze-fullscreen" : ""}`}>
        <div className="maze-seed-bar">
          <label>SEED<input value={seed} onChange={(event) => setSeed(event.target.value.replace(/[^0-9]/g, "").slice(0, 12))} /></label>
          {!mazeFullscreen && <>
            <button type="button" onClick={refreshSeed} aria-label="Generate new maze seed">↻</button>
            <button type="button" onClick={() => setMazeFullscreen(true)} aria-label="Fullscreen maze board">⛶</button>
          </>}
          {mazeFullscreen && <>
            <button type="button" onClick={() => setMazeZoom((current) => Math.max(.5, current - .25))} aria-label="Zoom out maze">−</button>
            <span className="maze-zoom-label">{Math.round(mazeZoom * 100)}%</span>
            <button type="button" onClick={() => setMazeZoom((current) => Math.min(3, current + .25))} aria-label="Zoom in maze">+</button>
            <button type="button" onClick={() => { setMazeZoom(1); setMazePan({ x: 0, y: 0 }); }} aria-label="Reset maze view" title="Reset view">⛶</button>
            <span className="maze-seed-break" />
            {ended && <button type="button" onClick={tryAgainMaze} aria-label="Try again, same seed" title="Try again, same seed">↻</button>}
            <button type="button" className="maze-seed-new" onClick={refreshSeed} aria-label="Generate new maze seed" title="New seed">NEW</button>
          </>}
        </div>
        {mazeFullscreen && <div className="maze-fs-topright">
          <div className="maze-fs-actions">
            {ended
              ? <>
                {canRevealCombos && <button type="button" className="maze-fs-action" onClick={() => setMazeShowCombos((current) => !current)}>{mazeShowCombos ? "Hide combos" : "Reveal combos"}</button>}
                <button type="button" className="maze-fs-action" onClick={() => setMazeShowPoints((current) => !current)}>{mazeShowPoints ? "Hide points" : "Reveal points"}</button>
                {mazeShowPoints && <button type="button" className="maze-fs-action" onClick={toggleMazeHeatmap}>{mazeShowHeatmap ? "Hide heatmap" : "Reveal heatmap"}</button>}
                {mazeShowPoints && <button type="button" className="maze-fs-action" onClick={toggleMaze3d}>{mazeShow3d ? "Hide 3D bars" : "Reveal 3D bars"}</button>}
                {fog && <button type="button" className="maze-fs-action" onClick={() => setMazeRevealAll((current) => !current)}>{mazeRevealAll ? "Hide maze" : "Reveal maze"}</button>}
                <button type="button" className="maze-fs-action" onClick={newMazeGame}>New game ↻</button>
              </>
              : <button type="button" className="maze-fs-action primary maze-fullscreen-submit" disabled={!mazeCanSubmit} onClick={submitMazeAttempt} aria-label="Submit attempt" title="Submit attempt">✓</button>}
            <button type="button" className="maze-fs-action maze-fs-close" onClick={() => { setMazeFullscreen(false); setMazePan({ x: 0, y: 0 }); setMazeDragging(false); }} aria-label="Close fullscreen maze board" title="Exit fullscreen">×</button>
          </div>
          {mazeViewControls && <div className="maze-fs-heatmap">{mazeViewControls}</div>}
          <div className="maze-fs-stats" aria-label="Selections and attempt">
            <span>Picks <b>{mazeSelectionCount()}/{gameConfig.mazeRun.movesPerAttempt}</b></span>
            <span>Attempt <b>{attemptNumber}/{gameConfig.mazeRun.attemptsPerSeed}</b></span>
          </div>
          {pinToolbar}
        </div>}
        {mazeFullscreen && <div className="maze-fs-highscores maze-highscores" aria-label="Session highscores">{mazeHighscoreList}</div>}
        {mazeFullscreen && <div className="maze-fs-score maze-attempts-list" aria-label="Attempts and score">{mazeAttemptList}</div>}
        <div
          ref={mazeViewportRef}
          className={`maze-board ${mazeHeatmapField ? "maze-board-heatmap" : ""} ${mazeTerrainData || (mazeHeatmapField && mazeHeatmapOpacity >= 0.99) ? "maze-board-covered" : ""} ${mazeFullscreen ? "maze-board-fullscreen" : ""} ${mazeDragging ? "dragging" : ""} ${pinTool ? "pin-tool" : ""}`}
          onMouseDown={startMazeDrag}
          onMouseMove={moveMazeDrag}
          onMouseUp={stopMazeDrag}
          onMouseLeave={stopMazeDrag}
          onContextMenu={(event) => event.preventDefault()}
          style={{
            ...(mazeFullscreen ? { transform: `translate(${mazePan.x}px, ${mazePan.y}px) scale(${mazeZoom})`, transformOrigin: "center" } : {}),
            ...(pinTool ? { "--pin-cursor": pinCursor(pinTool, pinTool === "pin" ? pinColours[pinColour] : pinTool === "edit" ? pinColours[editColour] : "#d6f25d") } : {}),
          } as React.CSSProperties}
        >
          <svg className="maze-lines" viewBox="0 0 900 900" preserveAspectRatio="none" aria-hidden="true">
            {attempts.map((attempt, attemptIndex) => {
              const points = [center, ...attempt.positions].map((position) => `${position % size * 100 + 50},${Math.floor(position / size) * 100 + 50}`).join(" ");
              return <polyline key={attempt.id} className="maze-attempt-line" points={points} stroke={attemptColor(attemptIndex)} strokeOpacity={gameConfig.mazeRun.attemptLineOpacity} />;
            })}
            {path.slice(1).map((position, index) => {
              const from = path[index];
              const x1 = (from % size * 100) + 50;
              const y1 = (Math.floor(from / size) * 100) + 50;
              const x2 = (position % size * 100) + 50;
              const y2 = (Math.floor(position / size) * 100) + 50;
              return <line key={`${from}-${position}`} x1={x1} y1={y1} x2={x2} y2={y2} />;
            })}
          </svg>
          {mazeHeatmapField && <MazeHeatmap field={mazeHeatmapField} cells={mazeHeatmapCells} columns={size} rows={size} opacity={mazeHeatmapOpacity} renderPin={(position) => (pinsVisible && pins.has(position) ? mazePinMark(position, true) : null)} />}
          {mazeTerrainData && <div className="maze-terrain-layer" onMouseDown={(event) => event.stopPropagation()}><Suspense fallback={null}><MazeTerrain cells={mazeTerrainData.cells} names={mazeTerrainData.labels} images={mazeTerrainData.tops} originals={mazeTerrainData.originals} columns={size} rows={size} start={center} paths={terrainPaths} pins={terrainPins} imageOpacity={mazeTerrainOpacity} onBarClick={pinTool ? applyPin : undefined} /></Suspense></div>}
          {Array.from({ length: size * size }, (_, position) => {
            const sourceIndex = gridIndexes[position];
            const name = sourceIndex >= 0 ? cells[sourceIndex] : "";
            const source = assetUrl(images[name]?.thumbnail_url || images[name]?.image_url);
            const isUsed = usedPositions.has(position);
            const isCurrent = path[path.length - 1] === position;
            const existingPathCard = path.includes(position);
            const nextPath = [...path, position];
            const canMove = position === center
              || (existingPathCard && !isUsed)
              || (!isUsed && positionIsAdjacent(path[path.length - 1], position) && mazeSelectionCount(nextPath) <= gameConfig.mazeRun.movesPerAttempt);
            const hidden = !fogVisible(position);
            const comboContext = revealedCombos.get(position);
            const disabled = fog
              ? position === center || existingPathCard || isUsed || !canMove
              : position !== center && (!canMove || isUsed);
            return <button
              type="button"
              key={position}
              className={`maze-card ${position === center ? "start" : ""} ${isUsed ? "used" : ""} ${path.includes(position) ? "path" : ""} ${isCurrent ? "current" : ""} ${hidden ? "fogged" : ""} ${fog && !disabled ? "fog-reachable" : ""} ${comboContext ? "combo-hl" : ""}`}
              style={comboContext ? { "--combo-color": comboColor(comboContextOrder.indexOf(comboContext)) } as React.CSSProperties : undefined}
              disabled={pinTool ? false : disabled}
              aria-label={hidden ? "Hidden card" : undefined}
              onClick={() => pinTool ? applyPin(position) : selectMazeCard(position)}
            >
              {hidden ? null : position === center
                ? <span className="maze-start">START</span>
                : source ? <ThumbImage url={images[name]?.thumbnail_url || images[name]?.image_url} alt="" className="maze-card-image" cors animated /> : <div className="maze-card-image" />}
              {!hidden && position !== center && name && <span className="maze-card-name">{name}</span>}
              {mazeShowPoints && ended && !hidden && position !== center && name && (() => {
                const tier = mazeCardTier(position);
                return tier === null ? null : <>
                  <span className="maze-card-tier" style={{ color: `hsl(${tierHue(tier, board?.grid.length ?? size)} 85% 68%)` }}>T{tier}</span>
                  <span className="maze-card-points">{mazeCardScore(position)}</span>
                </>;
              })()}
              {pinsVisible && !hidden && pins.has(position) && mazePinMark(position, mazeShowPoints && ended)}
            </button>;
          })}
        </div>
      </div>
      <aside className="maze-side">
        <div className="maze-progress"><span>Selections</span><strong>{mazeSelectionCount()} / {gameConfig.mazeRun.movesPerAttempt}</strong></div>
        {!mazeFullscreen && pinToolbar}
        <p className="maze-fog-note">Combo mode: {comboMode === "forgiving" ? "Forgiving" : "Adjacent"}</p>
        {fog && <p className="maze-fog-note">{fogDeadEnd ? "Dead end - submit what you have." : "Fog of War: you only see the cards next to your last pick, and you cannot step back."}</p>}
        <button type="button" className="maze-submit" disabled={!mazeCanSubmit} onClick={submitMazeAttempt}>
          {attemptNumber >= gameConfig.mazeRun.attemptsPerSeed ? "Finish attempt" : "Submit attempt"} <kbd className="key-hint">Space</kbd>
        </button>
        {canRevealCombos && <button type="button" className="maze-submit" onClick={() => setMazeShowCombos((current) => !current)}>{mazeShowCombos ? "Hide combos" : "Reveal combos"}</button>}
        {ended && <button type="button" className="maze-submit" onClick={() => setMazeShowPoints((current) => !current)}>{mazeShowPoints ? "Hide points" : "Reveal points"}</button>}
        {ended && mazeShowPoints && <button type="button" className="maze-submit" onClick={toggleMazeHeatmap}>{mazeShowHeatmap ? "Hide heatmap" : "Reveal heatmap"}</button>}
        {ended && mazeShowPoints && <button type="button" className="maze-submit" onClick={toggleMaze3d}>{mazeShow3d ? "Hide 3D bars" : "Reveal 3D bars"}</button>}
        {mazeViewControls}
        {ended && fog && <button type="button" className="maze-submit" onClick={() => setMazeRevealAll((current) => !current)}>{mazeRevealAll ? "Hide maze" : "Reveal maze"}</button>}
        {ended && <button type="button" className="maze-submit" onClick={tryAgainMaze}>Try again ↻</button>}
        {ended && <button type="button" className="maze-submit" onClick={newMazeGame}>New game, new seed ↻ <kbd className="key-hint">Space</kbd></button>}
      </aside>
    </div>
    <div className="maze-results">
      <section>
        <p className="eyebrow">ATTEMPTS</p>
        {mazeAttemptList}
      </section>
      <aside className="maze-highscores">
        {mazeHighscoreList}
      </aside>
    </div>
  </section>;
}

function ComboPicker({ onBack }: { onBack: () => void }) {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [mode, setMode] = useState<GameMode | null>(null);
  const [roll, setRoll] = useState<number[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [attempts, setAttempts] = useState<ComboAttempt[]>([]);
  const [timeLeft, setTimeLeft] = useState<number>(gameConfig.comboPicker.timedDurationSeconds);
  const [triesLeft, setTriesLeft] = useState<number>(gameConfig.comboPicker.turnAttempts);
  const [highscores, setHighscores] = useState<Record<GameMode, ComboAttempt[]>>({ timed: [], turn: [] });
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [comboEffect, setComboEffect] = useState<{ key: number; count: number } | null>(null);
  const attemptId = useRef(0);

  useEffect(() => {
    fetchJson<BoardData>("board", `${API}/api/v1/board`).then(setBoard).catch(() => setBoard(null));
  }, []);

  useEffect(() => {
    if (!board) return;
    const queries = board.grid.flat().filter(Boolean);
    fetchJson<{ results?: Record<string, ImageResult | null> }>(
      "game-images",
      `${API}/api/v1/images`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ queries }) },
    ).then((response) => setImages(response.results || {})).catch(() => undefined);
  }, [board]);

  function rollCards() {
    if (!board) return;
    const indexes = board.grid.flatMap((row, rowIndex) =>
      row.map((name, colIndex) => name ? rowIndex * board.grid.length + colIndex : -1).filter((index) => index >= 0)
    );
    if (!indexes.length) {
      setRoll([]);
      setSelected([]);
      setComboEffect(null);
      return;
    }
    for (let index = indexes.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(Math.random() * (index + 1));
      [indexes[index], indexes[swap]] = [indexes[swap], indexes[index]];
    }
    setRoll(indexes.slice(0, gameConfig.comboPicker.cardsToChoose));
    setSelected([]);
  }

  function startGame(nextMode: GameMode) {
    setMode(nextMode);
    setStarted(true);
    setEnded(false);
    setAttempts([]);
    setTimeLeft(gameConfig.comboPicker.timedDurationSeconds);
    setTriesLeft(gameConfig.comboPicker.turnAttempts);
    rollCards();
  }

  const cells = board?.grid.flat() || [];
  const size = board?.grid.length || 20;

  function tierForIndex(index: number) {
    const row = Math.floor(index / size);
    const column = index % size;
    const tier = (size - 1) * 2 - (row + column) + 1;
    return Math.max(1, Math.min((size - 1) * 2 + 1, tier));
  }

  function cardScore(index: number) {
    return (size - 1) * 2 + 2 - tierForIndex(index);
  }

  function groupedAttemptIndexes(indexes: number[]) {
    const groups = new Map<string, number[]>();
    indexes.forEach((index) => {
      const context = cardContext(cells[index]);
      groups.set(context, [...(groups.get(context) || []), index]);
    });
    return Array.from(groups.entries())
      .map(([context, cardIndexes]) => ({
        context,
        indexes: cardIndexes.sort((a, b) => cardScore(b) - cardScore(a)),
        total: cardIndexes.reduce((sum, index) => sum + cardScore(index), 0),
      }))
      .sort((a, b) => b.total - a.total);
  }

  function uniqueContextCount() {
    return new Set(selected.map((index) => cardContext(cells[index]))).size;
  }

  function toggleCard(index: number) {
    if (ended || (mode === "turn" && triesLeft <= 0)) return;
    setSelected((current) => {
      if (current.includes(index)) return current.filter((value) => value !== index);
      const selectedContexts = new Set(current.map((value) => cardContext(cells[value])));
      const nextContext = cardContext(cells[index]);
      if (selectedContexts.size >= gameConfig.comboPicker.selectionsAllowed && !selectedContexts.has(nextContext)) return current;
      const nextCount = current.filter((value) => cardContext(cells[value]) === nextContext).length + 1;
      if (nextCount >= 2) playComboEffect(nextCount);
      return [...current, index];
    });
  }

  function playComboEffect(count: number) {
    setComboEffect({ key: Date.now(), count });
    window.setTimeout(() => setComboEffect(null), 650);
    try {
      const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;
      const context = new AudioContextClass();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const base = 320 + Math.min(count, 6) * 55;
      oscillator.type = count >= 4 ? "square" : "sine";
      oscillator.frequency.setValueAtTime(base, context.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(base * (1.35 + count * .04), context.currentTime + .12);
      gain.gain.setValueAtTime(.08, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + .18);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + .18);
      oscillator.onended = () => context.close();
    } catch {}
  }

  function cardSelectionAvailable(index: number) {
    if (ended) return false;
    if (mode === "turn") return true;
    const selectedContexts = new Set(selected.map((value) => cardContext(cells[value])));
    const nextContext = cardContext(cells[index]);
    return selectedContexts.size < gameConfig.comboPicker.selectionsAllowed || selectedContexts.has(nextContext);
  }

  function recordAttempt(indexes: number[], names: string[], score: number) {
    const attempt: ComboAttempt = { id: ++attemptId.current, indexes, names, score };
    const nextAttempts = [...attempts, attempt].sort((a, b) => b.score - a.score);
    setAttempts(nextAttempts);
    return nextAttempts;
  }

  function submitAttempt() {
    if (!mode) return;
    if (mode === "timed") {
      if (selected.length === 0) {
        rollCards();
        return;
      }
      const score = selected.reduce((sum, index) => sum + cardScore(index), 0);
      recordAttempt(selected, selected.map((index) => cells[index]), score);
      rollCards();
      return;
    }
    if (uniqueContextCount() < gameConfig.comboPicker.selectionsAllowed) return;
    const score = selected.reduce((sum, index) => sum + cardScore(index), 0);
    const nextAttempts = recordAttempt(selected, selected.map((index) => cells[index]), score);
    const remaining = triesLeft - 1;
    setTriesLeft(remaining);
    if (remaining <= 0) {
      setEnded(true);
      setHighscores((current) => {
        const next = [...current.turn, nextAttempts[0]].filter((item): item is ComboAttempt => Boolean(item)).sort((a, b) => b.score - a.score).slice(0, 5);
        return { ...current, turn: next };
      });
    }
    else rollCards();
  }

  useEffect(() => {
    if (!started || mode !== "timed" || ended) return;
    if (timeLeft <= 0) {
      setEnded(true);
      setSelected([]);
      setHighscores((current) => {
        const bestScore = attempts[0]?.score || 0;
        if (bestScore <= 0) return current;
        const next = [...current.timed, attempts[0]].filter((item): item is ComboAttempt => Boolean(item)).sort((a, b) => b.score - a.score).slice(0, 5);
        return { ...current, timed: next };
      });
      return;
    }
    const timer = window.setTimeout(() => setTimeLeft((current) => current - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [timeLeft, started, mode, ended, attempts]);

  function tryAgain() {
    setEnded(false);
    setAttempts([]);
    setSelected([]);
    if (mode === "timed") setTimeLeft(gameConfig.comboPicker.timedDurationSeconds);
    if (mode === "turn") setTriesLeft(gameConfig.comboPicker.turnAttempts);
    rollCards();
  }

  function highscoreWidth() {
    const maxCards = Math.max(
      0,
      ...attempts.map((attempt) => attempt.indexes.length),
      ...highscores[mode || "timed"].map((attempt) => attempt.indexes.length),
    );
    if (maxCards === 0) return 220;
    return Math.max(220, 34 * maxCards + Math.max(0, maxCards - 1) * 3 + 82);
  }

  // Space: roll again / skip / submit while playing, start a new round once finished.
  const comboCanSubmit = mode === "turn" ? uniqueContextCount() >= gameConfig.comboPicker.selectionsAllowed : true;
  useSpaceKey(
    !started || !mode ? null : ended ? tryAgain : comboCanSubmit ? submitAttempt : () => undefined,
    { phase: ended ? "end" : "run", armDelayMs: ended ? 600 : 0 },
  );

  if (!started) return <section className="combo-page">
    <button type="button" className="back-button" onClick={onBack}>← All games</button>
    <p className="eyebrow">COMBO PICKER</p>
    <h1>Choose <em>a mode.</em></h1>
    <div className="mode-grid">
      <button type="button" className="mode-card" onClick={() => startGame("timed")}><span>Timed</span><h2>{gameConfig.comboPicker.timedDurationSeconds} seconds</h2><p>Select cards, then roll again. Empty rolls skip the attempt.</p></button>
      <button type="button" className="mode-card" onClick={() => startGame("turn")}><span>Turn based</span><h2>{gameConfig.comboPicker.turnAttempts} tries</h2><p>Submit {gameConfig.comboPicker.selectionsAllowed} unique contexts before using a try.</p></button>
    </div>
  </section>;

  return <section className="combo-page">
    <button type="button" className="back-button" onClick={onBack}>← All games</button>
    <div className="combo-heading">
      <div><p className="eyebrow">COMBO PICKER · {mode === "timed" ? "TIMED" : "TURN BASED"}</p><h1>{mode === "timed" ? `${timeLeft}s` : `${triesLeft} tries left`}</h1></div>
    </div>
    {ended && <div className="game-end-panel">
      <div className="game-end-summary">
        <div><p className="eyebrow">ROUND COMPLETE</p><strong>{attempts[0]?.score || 0}</strong><span>Best score</span></div>
        <button type="button" onClick={tryAgain}>Try again ↻ <kbd className="key-hint">Space</kbd></button>
      </div>
      {attempts[0] && <div className="best-attempt">
        {groupedAttemptIndexes(attempts[0].indexes).map((group) => <div className="selection-column" key={group.context}>
          {group.indexes.map((index) => {
            const name = cells[index];
            const source = assetUrl(images[name]?.thumbnail_url || images[name]?.image_url);
            const tier = tierForIndex(index);
            return <article className="full-result-card" key={index}>
              {source ? <RemoteImage source={source} alt={name} className="full-result-card-image" /> : <div className="full-result-card-image" />}
              <strong>{name}</strong>
              <div><span>Tier {tier}</span><b>{cardScore(index)} pts</b></div>
            </article>;
          })}
          <span className="selection-total">{group.total} pts selection</span>
        </div>)}
      </div>}
    </div>}
    {comboEffect && <div key={comboEffect.key} className={`combo-effect combo-effect-${Math.min(comboEffect.count, 6)}`}>COMBO x{comboEffect.count}</div>}
    <div className="combo-play">
    <div className="combo-grid">
      {roll.map((index) => {
        const name = cells[index];
        const source = assetUrl(images[name]?.thumbnail_url || images[name]?.image_url);
        return <button type="button" key={index} disabled={!cardSelectionAvailable(index)} className={`combo-card ${selected.includes(index) ? "selected" : ""}`} onClick={() => toggleCard(index)}>
          {source ? <RemoteImage source={source} alt="" className="combo-card-image" /> : <div className="combo-card-image combo-card-placeholder">Loading</div>}
          <span>{name}</span>{selected.includes(index) && <b>✓</b>}
        </button>;
      })}
    </div>
    <aside className="combo-side" aria-label="Selection and submit">
      <strong className="combo-side-clock">{mode === "timed" ? `${timeLeft}s` : `${triesLeft} tries left`}</strong>
      <span className="combo-side-count">{selected.length} cards</span>
      <span className="combo-side-count">{uniqueContextCount()} selection{uniqueContextCount() === 1 ? "" : "s"}{mode === "turn" ? ` / ${gameConfig.comboPicker.selectionsAllowed}` : ""}</span>
      {mode === "timed"
        ? <button type="button" disabled={ended} onClick={submitAttempt}>{selected.length ? "Roll again" : "Skip"} <kbd className="key-hint">Space</kbd></button>
        : <button type="button" disabled={uniqueContextCount() < gameConfig.comboPicker.selectionsAllowed || ended} onClick={submitAttempt}>Submit <kbd className="key-hint">Space</kbd></button>}
    </aside>
    </div>
    <div className="combo-results" style={{ gridTemplateColumns: `minmax(0,1fr) ${highscoreWidth()}px` }}>
      <section>
        <p className="eyebrow">ATTEMPTS</p>
        {attempts.length === 0
          ? <p className="empty-result">No attempts yet.</p>
          : attempts.map((attempt) => <article className="attempt-row" key={attempt.id}>
              <strong>{attempt.score}</strong>
              <div className="attempt-cards">
                {attempt.indexes.map((index) => {
                  const name = cells[index];
                  const source = assetUrl(images[name]?.thumbnail_url || images[name]?.image_url);
                  return <div className="attempt-card" key={index} title={name}>
                    {source ? <RemoteImage source={source} alt={name} className="attempt-card-image" /> : <div className="attempt-card-image" />}
                  </div>;
                })}
              </div>
            </article>)}
      </section>
      <aside className="highscore-list" style={{ width: highscoreWidth() }}>
        <p className="eyebrow">SESSION HIGHSCORES · {mode === "timed" ? "TIMED" : "TURN"}</p>
        {mode && highscores[mode].length
          ? highscores[mode].map((attempt, index) => <div className="highscore-row" key={`${attempt.id}-${index}`}>
              <span>#{index + 1}</span><strong>{attempt.score}</strong>
              <div className="highscore-cards">{attempt.indexes.map((cardIndex) => {
                const name = cells[cardIndex];
                const source = assetUrl(images[name]?.thumbnail_url || images[name]?.image_url);
                return <div className="highscore-card" key={cardIndex} title={name}>{source ? <RemoteImage source={source} alt={name} className="highscore-card-image" /> : null}</div>;
              })}</div>
            </div>)
          : <p className="empty-result">No scores yet.</p>}
      </aside>
    </div>
  </section>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
