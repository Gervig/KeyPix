import { StagedChanges } from "./StagedChangesList";
import { reconcileCards, renameInOps, replayWithout, type StagedOp } from "./stagedChanges";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API, composeCardName, useBoard } from "./boardApi";
import { applyMove, countFilled, diffMoves, diamondRows, squareRows, readBoardLayout, BOARD_LAYOUT_KEY, pointsOf, slotRef, tierHue, tierOf, type BoardLayoutMode, type BoardLocation, type BoardState } from "./boardLayout";
import { TodoSection } from "./TodoSection";
import { ZoomPanViewport } from "./ZoomPanViewport";
import { assetUrl, ImageModal, type CardOverride } from "./main";
import { boardPercent, compareContexts, CONTEXT_SORT_LABELS, type ContextSortDirection, type ContextSortKey } from "./contextSort";
import { cleanContextInput, contextInputProblem, contextRenames } from "./contextRename";


type Held = { name: string; from: BoardLocation };
type Snap = { state: BoardState; ops: StagedOp[] };

/** Small, semi-transparent copy of the card that follows the pointer while dragging. */
function DragGhost({ name, imageUrl, pointerRef, ghostRef }: { name: string; imageUrl: string; pointerRef: React.MutableRefObject<{ x: number; y: number }>; ghostRef: React.MutableRefObject<HTMLDivElement | null> }) {
  return (
    <div
      ref={(node) => { ghostRef.current = node; }}
      className="drag-ghost"
      style={{ transform: `translate(${pointerRef.current.x + 14}px, ${pointerRef.current.y + 14}px)` }}
    >
      {imageUrl ? <img src={imageUrl} alt="" draggable={false} /> : <span className="drag-ghost-blank" />}
      <span>{name}</span>
    </div>
  );
}

type BoardSlotProps = {
  name: string;
  row: number;
  col: number;
  tier: number;
  points: number;
  hue: number | null;
  matched: boolean;
  pulse: boolean;
  heldName: string;
  imageUrl: string;
  onPlace: (row: number, col: number) => void;
  onOpen: (name: string) => void;
  onDown: (event: React.PointerEvent, name: string, row: number, col: number) => void;
};

// Memoised so that typing in a search box, hovering, dragging etc. only re-render the slots that actually changed.
const BoardSlot = memo(function BoardSlot({ name, row, col, tier, points, hue, matched, pulse, heldName, imageUrl, onPlace, onOpen, onDown }: BoardSlotProps) {
  const occupied = Boolean(name);
  return (
    <button
      type="button"
      data-slot
      data-row={row}
      data-col={col}
      data-tier={tier}
      style={hue === null ? undefined : ({ "--tier-hue": hue } as React.CSSProperties)}
      className={`edit-slot ${occupied ? "occupied" : "empty"} ${matched ? "search-match" : ""} ${pulse ? "destination-pulse" : ""}`}
      title={`${slotRef(row, col)} · tier ${tier} · ${points} pts${name ? ` · ${name}` : ""}`}
      onClick={() => onPlace(row, col)}
      onDoubleClick={() => occupied && onOpen(name)}
      onPointerDown={(event) => occupied && onDown(event, name, row, col)}
      aria-label={`${slotRef(row, col)}, ${occupied ? name : "empty"}, tier ${tier}, ${points} points`}
    >
      {hue !== null && <i className="tier-badge">{tier}</i>}
      {occupied ? <>
        {imageUrl ? <img src={imageUrl} alt="" draggable={false} loading="lazy" decoding="async" /> : <span className="edit-slot-placeholder" />}
        <span>{name}</span>
      </> : <><b>{slotRef(row, col)}</b>{heldName && <em>{`Place ${heldName}`}</em>}</>}
    </button>
  );
});

type RangeFilterProps = {
  label: string; min: number; max: number; step: number; low: number; high: number;
  format: (value: number) => string; isDefault: boolean;
  onLow: (value: number) => void; onHigh: (value: number) => void; onReset: () => void;
  ariaMin: string; ariaMax: string; resetLabel: string;
};

/** Two-thumb range slider with a reset-to-default button. */
function RangeFilter({ label, min, max, step, low, high, format, isDefault, onLow, onHigh, onReset, ariaMin, ariaMax, resetLabel }: RangeFilterProps) {
  const span = Math.max(1, max - min);
  return (
    <div className="context-card-range">
      <div className="context-card-range-label">
        <span className="context-range-title">
          {label}
          <button type="button" className="context-range-reset" aria-label={resetLabel} title={resetLabel} disabled={isDefault} onClick={onReset}>
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.600" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.500-5.800" /><path d="M20 4v5h-5" /></svg>
          </button>
        </span>
        <strong>{format(low)}–{format(high)}</strong>
      </div>
      <div className="context-range-track">
        <div className="context-range-fill" style={{ left: `${((low - min) / span) * 100}%`, right: `${100 - ((high - min) / span) * 100}%` }} />
        <input type="range" min={min} max={max} step={step} value={low} aria-label={ariaMin} onChange={(event) => onLow(Number(event.target.value))} />
        <input type="range" min={min} max={max} step={step} value={high} aria-label={ariaMax} onChange={(event) => onHigh(Number(event.target.value))} />
      </div>
    </div>
  );
}

export function EditBoardPage() {
  const boardApi = useBoard();
  const saved = boardApi.board;
  const [draft, setDraft] = useState<BoardState | null>(null);
  const [baseRevision, setBaseRevision] = useState(0);
  const [savedDraftSnapshot, setSavedDraftSnapshot] = useState<BoardState | null>(null);
  const [undoStack, setUndoStack] = useState<Snap[]>([]);
  const [redoStack, setRedoStack] = useState<Snap[]>([]);
  const [ops, setOps] = useState<StagedOp[]>([]);
  const nextOpId = useRef(1);
  const [held, setHeld] = useState<Held | null>(null);
  const [dragging, setDragging] = useState<Held | null>(null);
  const [search, setSearch] = useState("");
  const [todoSearch, setTodoSearch] = useState("");
  const [contextFilter, setContextFilter] = useState("");
  const [contextSort, setContextSort] = useState<{ key: ContextSortKey; direction: ContextSortDirection }>({ key: "amount", direction: "low" }); // starts as before: fewest cards first
  const [contextMinPercent, setContextMinPercent] = useState(0);
  const [contextMaxPercent, setContextMaxPercent] = useState(100);
  const [expandedContexts, setExpandedContexts] = useState<Set<string>>(new Set());
  const [contextMinCards, setContextMinCards] = useState(0);
  const [contextMaxCards, setContextMaxCards] = useState(1);
  const [onlyContextsWithBoardCards, setOnlyContextsWithBoardCards] = useState(false);
  const contextRangeInitialized = useRef(false);
  const previousContextLimit = useRef(1);
  const [contextSearch, setContextSearch] = useState<Record<string, string>>({}); // per context group: search text
  const [contextSearchOpen, setContextSearchOpen] = useState<Set<string>>(new Set());
  const [renamingContext, setRenamingContext] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [activeSection, setActiveSection] = useState("edit-board");
  const [changesInView, setChangesInView] = useState(true); // is the staged changes list itself on screen?
  const [dockOpen, setDockOpen] = useState(false); // the staged changes panel in the sticky bar
  const dockRef = useRef<HTMLDivElement | null>(null);
  const jumpBarRef = useRef<HTMLDivElement | null>(null);
  const pageRef = useRef<HTMLElement | null>(null);
  const [activeContextAdd, setActiveContextAdd] = useState<string | null>(null);
  const [contextCardName, setContextCardName] = useState("");
  const [images, setImages] = useState<Record<string, { image_url?: string; thumbnail_url?: string } | null>>({});
  const [overrides] = useState<Record<string, CardOverride>>({});
  const [modalName, setModalName] = useState<string | null>(null);
  const [banner, setBanner] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [highlight, setHighlight] = useState("");
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // Page content is max 1400px wide with 38px side padding; leave room for the viewport frame/padding.
  const stageWidth = Math.max(480, Math.min(viewportWidth, 1400) - 76 - 52);
  const [layout, setLayoutState] = useState<BoardLayoutMode>(readBoardLayout);
  function setLayout(next: BoardLayoutMode) {
    setLayoutState(next);
    try { window.localStorage.setItem(BOARD_LAYOUT_KEY, next); } catch { /* ignore */ }
  }
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const pointerRef = useRef({ x: -1000, y: -1000 });
  const dragRef = useRef<{ held: Held; startX: number; startY: number; moved: boolean } | null>(null);

  // The staged changes list moves into the sticky bar (collapsed) while the real list is scrolled out of view.
  const hasStagedChanges = ops.length > 0;
  useEffect(() => {
    if (!hasStagedChanges) { setChangesInView(true); return; }
    const element = document.getElementById("edit-changes");
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setChangesInView(entry.isIntersecting), { rootMargin: "-64px 0px 0px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasStagedChanges, !!draft]);
  const dockVisible = hasStagedChanges && !changesInView;
  useEffect(() => { if (!dockVisible) setDockOpen(false); }, [dockVisible]);
  useEffect(() => {
    if (!dockOpen) return;
    const onDown = (event: MouseEvent) => { if (!dockRef.current?.contains(event.target as Node)) setDockOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setDockOpen(false); };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [dockOpen]);

  // Other sticky bars (the card selection bar) stick right below the navigation bar, whatever height it has.
  useEffect(() => {
    const bar = jumpBarRef.current;
    const page = pageRef.current;
    if (!bar || !page) return;
    const update = () => page.style.setProperty("--edit-jump-height", `${bar.getBoundingClientRect().height}px`);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [!!draft]);

  const jumpSections = [
    { id: "edit-board", label: "Board" },
    ...(ops.length ? [{ id: "edit-changes", label: "Changes" }] : []),
    { id: "edit-todo", label: "TODO" },
    { id: "edit-contexts", label: "Context metrics" },
  ];

  // Highlight the link of the section that is at the top of the screen.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      let current = "";
      for (const section of jumpSections) {
        const element = document.getElementById(section.id);
        if (element && element.getBoundingClientRect().top <= 90) current = section.id;
      }
      // At the very bottom the last section is the one being read, even if it is too short to reach the top.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = jumpSections[jumpSections.length - 1].id;
      setActiveSection(current);
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    window.addEventListener("scroll", onScroll, { passive: true });
    update();
    return () => { window.removeEventListener("scroll", onScroll); if (frame) window.cancelAnimationFrame(frame); };
  }, [ops.length, !!draft]);

  useEffect(() => {
    if (!saved || draft) return;
    const state = { grid: saved.grid.map((row) => row.slice()), todos: saved.todos.slice() };
    setDraft(state);
    setSavedDraftSnapshot(state);
    setBaseRevision(saved.revision);
  }, [saved, draft]);

  const requestedImages = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!draft) return;
    // Only ask for cards we have not requested yet, instead of re-requesting the whole board after every move.
    const queries = [...new Set([...draft.grid.flat(), ...draft.todos].filter((name) => name && !requestedImages.current.has(name)))];
    if (!queries.length) return;
    queries.forEach((name) => requestedImages.current.add(name));
    fetch(`${API}/api/v1/images`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries }),
    }).then((response) => response.json()).then((body) => setImages((current) => ({ ...current, ...(body.results || {}) }))).catch(() => queries.forEach((name) => requestedImages.current.delete(name)));
  }, [draft?.grid, draft?.todos]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (draft && savedDraftSnapshot && diffMoves(savedDraftSnapshot, draft).length) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [draft, savedDraftSnapshot]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHeld(null);
        setDragging(null);
        dragRef.current = null;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        event.shiftKey ? redo() : undo();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });

  function commit(next: BoardState, message: string, op: Omit<StagedOp, "id">) {
    if (!draft) return;
    setUndoStack((stack) => [...stack, { state: draft, ops }]);
    setRedoStack([]);
    setDraft(next);
    setOps((current) => [...current, { ...op, id: nextOpId.current++ }]);
    setAnnouncement(message);
  }

  function undo() {
    if (!draft || undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setRedoStack((stack) => [{ state: draft, ops }, ...stack]);
    setUndoStack((stack) => stack.slice(0, -1));
    setDraft(previous.state);
    setOps(previous.ops);
  }

  function redo() {
    if (!draft || redoStack.length === 0) return;
    const next = redoStack[0];
    setUndoStack((stack) => [...stack, { state: draft, ops }]);
    setRedoStack((stack) => stack.slice(1));
    setDraft(next.state);
    setOps(next.ops);
  }

  /** Reverts one staged change; later changes that depended on it (e.g. moved the same card again) go with it. */
  function revertOp(id: number) {
    if (!draft || !savedDraftSnapshot) return;
    const { state, kept, dropped } = replayWithout(savedDraftSnapshot, ops, id);
    if (dropped.length && !window.confirm(`${dropped.length} later change${dropped.length === 1 ? " depends" : "s depend"} on this one and will be reverted too. Continue?`)) return;
    setUndoStack((stack) => [...stack, { state: draft, ops }]);
    setRedoStack([]);
    setDraft(reconcileCards(state, draft));
    setOps(kept);
    setAnnouncement("Change reverted");
  }

  function placeAt(from: BoardLocation, row: number, col: number) {
    if (!draft) return;
    const occupied = draft.grid[row][col];
    const card = from.type === "todo" ? from.name : draft.grid[from.row][from.col];
    if (!card) return;
    const next = applyMove(draft, from, { type: "board", row, col });
    if (JSON.stringify(next) === JSON.stringify(draft)) return;
    commit(next, occupied ? `${card} swapped with ${occupied} at ${slotRef(row, col)}` : `${card} moved to ${slotRef(row, col)}`, {
      card,
      from: from.type === "board" ? { row: from.row, col: from.col } : null,
      to: { row, col },
      occupant: occupied,
    });
    setHeld(null);
    setHighlight(`${row}:${col}`);
    window.setTimeout(() => setHighlight(""), 600);
  }

  function sendToTodo(from: BoardLocation) {
    if (!draft) return;
    if (from.type === "todo" && from.name) {
      setHeld(null);
      return;
    }
    const card = from.type === "board" ? draft.grid[from.row][from.col] : from.name;
    if (!card) return;
    const next = applyMove(draft, from, { type: "todo" });
    commit(next, `${card} moved to TODO`, { card, from: from.type === "board" ? { row: from.row, col: from.col } : null, to: null, occupant: "" });
    setHeld(null);
  }

  function startPointer(event: React.PointerEvent, heldCard: Held) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    dragRef.current = { held: heldCard, startX: event.clientX, startY: event.clientY, moved: false };
    if (event.pointerType === "touch") {
      window.setTimeout(() => {
        if (dragRef.current?.held === heldCard) setDragging(heldCard);
      }, 250);
    }
  }

  const latest = useRef({ held, placeAt, startPointer });
  latest.current = { held, placeAt, startPointer };
  const onSlotPlace = useCallback((row: number, col: number) => {
    const { held: current, placeAt: place } = latest.current;
    if (current) place(current.from, row, col);
  }, []);
  const onSlotOpen = useCallback((name: string) => setModalName(name), []);
  const onSlotDown = useCallback((event: React.PointerEvent, name: string, row: number, col: number) => {
    latest.current.startPointer(event, { name, from: { type: "board", row, col } });
  }, []);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const pending = dragRef.current;
      if (!pending) return;
      const distance = Math.hypot(event.clientX - pending.startX, event.clientY - pending.startY);
      if (distance > 5) pending.moved = true;
      if (!pending.moved) return;
      pointerRef.current = { x: event.clientX, y: event.clientY };
      setDragging(pending.held);
      if (ghostRef.current) {
        ghostRef.current.style.transform = `translate(${event.clientX + 14}px, ${event.clientY + 14}px)`;
      }
    };
    const up = (event: PointerEvent) => {
      const pending = dragRef.current;
      if (!pending) {
        setDragging(null);
        return;
      }
      if (!pending.moved) {
        setHeld(pending.held);
      } else {
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-slot], [data-drop='todo']");
        if (target?.matches("[data-slot]")) {
          placeAt(pending.held.from, Number(target.dataset.row), Number(target.dataset.col));
        } else if (target?.matches("[data-drop='todo']")) {
          sendToTodo(pending.held.from);
        }
      }
      dragRef.current = null;
      setDragging(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  });

  async function save() {
    if (!draft) return;
    try {
      const next = await boardApi.saveLayout(draft.grid, draft.todos, baseRevision);
      const state = { grid: next.grid.map((row) => row.slice()), todos: next.todos.slice() };
      setDraft(state);
      setSavedDraftSnapshot(state);
      setBaseRevision(next.revision);
      setUndoStack([]);
      setRedoStack([]);
      setOps([]);
      setBanner("");
      setAnnouncement("Saved");
    } catch (error) {
      setBanner(error instanceof Error ? error.message : "Could not save changes");
    }
  }

  async function addCard(name: string) {
    try {
      const next = await boardApi.addTodo(name);
      setBaseRevision(next.revision);
      setDraft((current) => current ? { ...current, todos: [name, ...current.todos.filter((item) => item !== name)] } : current);
      setHighlight(`todo:${name}`);
      window.setTimeout(() => setHighlight(""), 600);
    } catch (error) {
      setBanner(error instanceof Error ? error.message : "Could not add card");
    }
  }

  async function addCardToContext(context: string) {
    const name = contextCardName.trim();
    if (!name) return;
    const fullName = context === "No context" ? name : `${name} (${context})`;
    await addCard(fullName);
    setContextCardName("");
    setActiveContextAdd(null);
  }

  async function deleteCard(name: string) {
    if (!window.confirm(`Delete "${name}"?`)) return;
    try {
      const next = await boardApi.deleteTodo(name);
      setBaseRevision(next.revision);
      setDraft((current) => current ? { ...current, todos: current.todos.filter((item) => item !== name) } : current);
      setModalName(null);
    } catch (error) {
      setBanner(error instanceof Error ? error.message : "Could not delete card");
    }
  }

  const dependents = useMemo(() => {
    const result: Record<number, number> = {};
    if (!savedDraftSnapshot) return result;
    for (const op of ops) result[op.id] = replayWithout(savedDraftSnapshot, ops, op.id).dropped.length;
    return result;
  }, [ops, savedDraftSnapshot]);

  const changes = draft && savedDraftSnapshot ? diffMoves(savedDraftSnapshot, draft) : [];
  const searchQuery = search.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!draft || !searchQuery) return [];
    const result: { name: string; row: number; col: number }[] = [];
    draft.grid.forEach((row, rowIndex) => row.forEach((name, colIndex) => {
      if (name.toLowerCase().includes(searchQuery)) result.push({ name, row: rowIndex, col: colIndex });
    }));
    return result;
  }, [draft, searchQuery]);

  const matchKeys = useMemo(() => new Set(matches.map((match) => `${match.row}:${match.col}`)), [matches]);

  const todoMatches = todoSearch.trim()
    ? draft?.todos.filter((name) => name.toLowerCase().includes(todoSearch.trim().toLowerCase()))
    : draft?.todos;

  const contextBoardCountLimit = useMemo(() => {
    if (!draft) return 1;
    const boardNames = new Set(draft.grid.flat().filter(Boolean));
    const counts = new Map<string, number>();
    [...draft.grid.flat(), ...draft.todos].filter(Boolean).forEach((name) => {
      const context = getCardContext(name) || "No context";
      if (boardNames.has(name)) counts.set(context, (counts.get(context) || 0) + 1);
    });
    return Math.max(1, ...Array.from(counts.values()));
  }, [draft, overrides]);

  useEffect(() => {
    if (!draft) return;
    const previousLimit = previousContextLimit.current;
    previousContextLimit.current = contextBoardCountLimit;
    if (!contextRangeInitialized.current) {
      setContextMaxCards(contextBoardCountLimit);
      contextRangeInitialized.current = true;
    } else {
      // A slider that is still at its far end keeps following the limit: without this, a context that gets more
      // cards on the board than the old limit (e.g. after sending a card to the board) would be filtered out.
      setContextMaxCards((current) => (current >= previousLimit ? contextBoardCountLimit : Math.min(current, contextBoardCountLimit)));
      setContextMinCards((current) => Math.min(current, contextBoardCountLimit));
    }
  }, [draft, contextBoardCountLimit]);

  const contextGroups = useMemo(() => {
    if (!draft) return [];
    const groups = new Map<string, string[]>();
    [...draft.grid.flat(), ...draft.todos].filter(Boolean).forEach((name) => {
      const context = getCardContext(name) || "No context";
      const cards = groups.get(context) || [];
      cards.push(name);
      groups.set(context, cards);
    });
    const query = contextFilter.trim().toLowerCase();
    const boardNames = new Set(draft.grid.flat().filter(Boolean));
    return Array.from(groups.entries())
      .filter(([context]) => !query || context.toLowerCase().includes(query))
      .filter(([, cards]) => {
        const onBoard = cards.filter((name) => boardNames.has(name)).length;
        return onBoard >= contextMinCards && onBoard <= contextMaxCards;
      })
      .filter(([, cards]) => {
        const percent = boardPercent({ total: cards.length, onBoard: cards.filter((name) => boardNames.has(name)).length });
        return percent >= contextMinPercent && percent <= contextMaxPercent;
      })
      .filter(([, cards]) => !onlyContextsWithBoardCards || cards.some((name) => boardNames.has(name)))
      .sort(([contextA, cardsA], [contextB, cardsB]) => compareContexts(
        { name: contextA, total: cardsA.length, onBoard: cardsA.filter((name) => boardNames.has(name)).length },
        { name: contextB, total: cardsB.length, onBoard: cardsB.filter((name) => boardNames.has(name)).length },
        contextSort.key,
        contextSort.direction,
      ));
  }, [draft, overrides, contextFilter, contextSort, contextMinCards, contextMaxCards, contextMinPercent, contextMaxPercent, onlyContextsWithBoardCards]);

  if (!draft) return <section className="edit-board-page"><p>{boardApi.loading ? "Loading board..." : boardApi.error || "Could not load board."}</p></section>;
  const size = draft.grid.length;
  const rows = layout === "square" ? squareRows(draft.grid) : diamondRows(draft.grid);

  function cardLabel(name: string) {
    return name;
  }

  function getCardContext(name: string) {
    if (Object.prototype.hasOwnProperty.call(overrides, name)) {
      const overrideContext = overrides[name]?.context?.trim() || "";
      const match = overrideContext.match(/\(([^()]*)\)\s*$/);
      return (match?.[1]?.trim() || overrideContext).trim();
    }
    const contextSource = name;
    const match = contextSource.match(/\(([^()]*)\)\s*$/);
    return (match?.[1]?.trim() || "").trim();
  }

  function modalCardName(name: string) {
    return overrides[name]?.name
      || name.replace(/\s*\([^()]*\)\s*$/, "").trim()
      || name;
  }

  function modalCardContext(name: string) {
    return getCardContext(name);
  }

  async function editModalCard(name: string, nextName: string, nextContext: string): Promise<string | void> {
    const target = composeCardName(nextName.trim() || modalCardName(name), nextContext);
    if (!target || target === name) return;
    try {
      const next = await boardApi.renameCard(name, target);
      // The rename is saved on the server already; mirror it in the draft, its snapshot and the undo history
      // so unsaved moves are kept and the rename never shows up as a layout change.
      const swap = (state: BoardState): BoardState => ({
        grid: state.grid.map((row) => row.map((item) => (item === name ? target : item))),
        todos: state.todos.map((item) => (item === name ? target : item)),
      });
      setDraft((current) => (current ? swap(current) : current));
      setSavedDraftSnapshot((current) => (current ? swap(current) : current));
      const swapSnap = (snap: Snap): Snap => ({ state: swap(snap.state), ops: renameInOps(snap.ops, name, target) });
      setUndoStack((stack) => stack.map(swapSnap));
      setRedoStack((stack) => stack.map(swapSnap));
      setOps((current) => renameInOps(current, name, target));
      setBaseRevision(next.revision);
      setImages((current) => ({ ...current, [target]: current[name] ?? null }));
      setModalName(target);
    } catch (error) {
      return error instanceof Error ? error.message : "Could not rename the card";
    }
  }

  /** Collapsing a context group also clears and closes its card search. */
  function collapseContexts(contexts: string[] | "all") {
    if (contexts === "all") {
      setExpandedContexts(new Set());
      setContextSearch({});
      setContextSearchOpen(new Set());
      return;
    }
    setExpandedContexts((current) => { const next = new Set(current); contexts.forEach((context) => next.delete(context)); return next; });
    setContextSearch((current) => { const next = { ...current }; contexts.forEach((context) => delete next[context]); return next; });
    setContextSearchOpen((current) => { const next = new Set(current); contexts.forEach((context) => next.delete(context)); return next; });
  }

  function toggleContextGroup(context: string) {
    if (expandedContexts.has(context)) collapseContexts([context]);
    else setExpandedContexts((current) => new Set(current).add(context));
  }

  function toggleContextSearch(context: string) {
    if (contextSearchOpen.has(context)) {
      setContextSearchOpen((current) => { const next = new Set(current); next.delete(context); return next; });
      setContextSearch((current) => { const next = { ...current }; delete next[context]; return next; });
      return;
    }
    setExpandedContexts((current) => new Set(current).add(context)); // the search belongs to the card list, so open the group
    setContextSearchOpen((current) => new Set(current).add(context));
  }

  function startContextRename(context: string) {
    setRenamingContext(context);
    setRenameValue(context);
    setRenameError("");
  }

  function cancelContextRename() {
    setRenamingContext(null);
    setRenameError("");
  }

  async function submitContextRename(oldContext: string) {
    if (!draft) return;
    const problem = contextInputProblem(renameValue);
    if (problem) { setRenameError(problem); return; }
    const newContext = cleanContextInput(renameValue);
    if (newContext === oldContext) { cancelContextRename(); return; }
    if (!window.confirm(`Rename context ${oldContext} to ${newContext}, are you sure?`)) return;
    setRenameBusy(true);
    setRenameError("");
    try {
      const next = await boardApi.renameContext(oldContext, newContext);
      // Saved on the server already; mirror it in the draft, its snapshot and the undo history so unsaved
      // moves are kept and the rename never shows up as a layout change.
      const renamed = new Map(contextRenames([...draft.grid.flat(), ...draft.todos], oldContext, newContext));
      const swapName = (item: string) => renamed.get(item) ?? item;
      const swap = (state: BoardState): BoardState => ({ grid: state.grid.map((row) => row.map(swapName)), todos: state.todos.map(swapName) });
      const swapSnap = (snap: Snap): Snap => ({ state: swap(snap.state), ops: [...renamed].reduce((ops, [from, to]) => renameInOps(ops, from, to), snap.ops) });
      setDraft((current) => (current ? swap(current) : current));
      setSavedDraftSnapshot((current) => (current ? swap(current) : current));
      setUndoStack((stack) => stack.map(swapSnap));
      setRedoStack((stack) => stack.map(swapSnap));
      setOps((current) => [...renamed].reduce((all, [from, to]) => renameInOps(all, from, to), current));
      setHeld((current) => {
        if (!current) return current;
        const from = current.from.type === "todo" ? { ...current.from, name: swapName(current.from.name ?? current.name) } : current.from;
        return { name: swapName(current.name), from };
      });
      setImages((current) => {
        const updated = { ...current };
        renamed.forEach((to, from) => { if (current[from]) updated[to] = current[from]; });
        return updated;
      });
      setExpandedContexts((current) => { if (!current.has(oldContext)) return current; const updated = new Set(current); updated.delete(oldContext); updated.add(newContext); return updated; });
      setContextSearch((current) => { if (!(oldContext in current)) return current; const { [oldContext]: text, ...rest } = current; return { ...rest, [newContext]: text }; });
      setContextSearchOpen((current) => { if (!current.has(oldContext)) return current; const updated = new Set(current); updated.delete(oldContext); updated.add(newContext); return updated; });
      setBaseRevision(next.revision);
      setRenamingContext(null);
      setAnnouncement(`Renamed context ${oldContext} to ${newContext}`);
    } catch (error) {
      setRenameError(error instanceof Error ? error.message : "Could not rename the context");
    } finally {
      setRenameBusy(false);
    }
  }

  function jumpTo(id: string | null) {
    const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const behavior: ScrollBehavior = smooth ? "smooth" : "auto";
    if (!id) { window.scrollTo({ top: 0, behavior }); return; }
    document.getElementById(id)?.scrollIntoView({ behavior, block: "start" });
  }

  function isDeleteAllowed(name: string) {
    if (!saved || !draft) return false;
    return saved.todos.some((item) => item === name) && draft.todos.some((item) => item === name);
  }

  function getModalPosition(name: string) {
    if (!draft) return null;
    for (let row = 0; row < draft.grid.length; row += 1) {
      for (let col = 0; col < draft.grid[row].length; col += 1) {
        if (draft.grid[row][col] === name) return { row, col };
      }
    }
    return null;
  }

  const modalPosition = modalName ? getModalPosition(modalName) : null;
  const modalInTodo = modalName ? draft.todos.some((name) => name === modalName) : false;
  const modalLocationLabel = modalName
    ? modalPosition
      ? `${slotRef(modalPosition.row, modalPosition.col)} · tier ${tierOf(modalPosition.row, modalPosition.col, size)} · ${pointsOf(modalPosition.row, modalPosition.col, size)} pts`
      : "TODO · not on board"
    : undefined;
  const modalAvailableSlots = modalName
    ? draft.grid.flatMap((row, rowIndex) => row.map((name, colIndex) => ({
      row: rowIndex,
      col: colIndex,
      name,
      ref: slotRef(rowIndex, colIndex),
      tier: tierOf(rowIndex, colIndex, size),
      hue: tierHue(tierOf(rowIndex, colIndex, size), size),
    })).filter((slot) => !slot.name))
      .sort((a, b) => a.tier - b.tier)
    : [];


  const stagedList = (
    <StagedChanges
      ops={ops}
      size={size}
      dependents={dependents}
      onRevert={revertOp}
      onHover={(op) => setHighlight(op ? (op.to ? `${op.to.row}:${op.to.col}` : op.from ? `${op.from.row}:${op.from.col}` : "") : "")}
    />
  );

  return (
    <section className="edit-board-page" ref={pageRef}>
      <div className="edit-jump" ref={jumpBarRef} role="navigation" aria-label="Jump to a section">
        <div className="edit-jump-links">
          <button type="button" className={activeSection === "" ? "active" : ""} onClick={() => jumpTo(null)}>↑ Top</button>
          {jumpSections.map((section) => (
            <button type="button" key={section.id} className={activeSection === section.id ? "active" : ""} onClick={() => jumpTo(section.id)}>{section.label}</button>
          ))}
        </div>
        {dockVisible && (
          <div className="edit-jump-dock" ref={dockRef}>
            <button type="button" className="dock-toggle" aria-expanded={dockOpen} onClick={() => setDockOpen((open) => !open)}>
              Staged changes <b>{ops.length}</b> <i aria-hidden="true">{dockOpen ? "▴" : "▾"}</i>
            </button>
            <button type="button" className="dock-save" onClick={save} disabled={!changes.length}>Save changes ({changes.length})</button>
            {dockOpen && <div className="edit-jump-dock-panel">{stagedList}</div>}
          </div>
        )}
      </div>
      <header className="edit-toolbar edit-jump-target" id="edit-board">
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find on board…" aria-label="Find card on board" />
        <button type="button" onClick={undo} disabled={!undoStack.length}>Undo</button>
        <button type="button" onClick={redo} disabled={!redoStack.length}>Redo</button>
        <button type="button" className="save-button" onClick={save} disabled={!changes.length}>Save changes ({changes.length})</button>
        <button type="button" onClick={() => {
          if (changes.length && !window.confirm("Discard unsaved changes?")) return;
          setDraft(savedDraftSnapshot ? { grid: savedDraftSnapshot.grid.map((row) => row.slice()), todos: [...savedDraftSnapshot.todos] } : draft);
          setUndoStack([]);
          setRedoStack([]);
          setOps([]);
        }}>Discard</button>
        <div className="edit-layout-switch" role="group" aria-label="Board format">
          <button type="button" className={layout === "square" ? "active" : ""} aria-pressed={layout === "square"} onClick={() => setLayout("square")}>Square</button>
          <button type="button" className={layout === "diamond" ? "active" : ""} aria-pressed={layout === "diamond"} onClick={() => setLayout("diamond")}>Diamond</button>
        </div>
        <span>Board {countFilled(draft.grid)}/{size * size}</span>
        <span>TODO {draft.todos.length}</span>
      </header>
      {ops.length > 0 && <div id="edit-changes" className="edit-jump-target">{stagedList}</div>}
      {banner && <div className="edit-banner">{banner}<button type="button" onClick={() => boardApi.reload().then(() => setBanner(""))}>Reload</button><button type="button" onClick={() => setBanner("")}>Keep editing</button></div>}
      <div className="edit-board-layout">
        <div className="edit-diamond-area">
          {layout === "square" && (
            <div className="tier-legend" aria-label="Tier colour scale">
              <span>T1 · {pointsOf(size - 1, size - 1, size)} pts</span>
              <div className="tier-legend-bar" style={{ background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((f) => `hsl(${tierHue(1 + f * (2 * size - 2), size)} 70% 50%)`).join(",")})` }} />
              <span>T{2 * size - 1} · {pointsOf(0, 0, size)} pts</span>
            </div>
          )}
          <ZoomPanViewport minZoom={0.5} maxZoom={6} className="edit-viewport" autoSize wheelLocked={() => dragRef.current !== null}>
            <div className={`diamond-stage edit-diamond-stage ${layout === "square" ? "edit-square" : ""}`} style={{ width: layout === "square" ? stageWidth : Math.min(stageWidth, 960) }}>
              <div className={layout === "square" ? "diamond-grid edit-square-grid" : "diamond-grid"} style={layout === "square" ? { gridTemplateColumns: `repeat(${size}, 1fr)` } : undefined}>
                {rows.map((row, rowIndex) => (
                  <div className={layout === "square" ? "square-row" : "diamond-row"} key={rowIndex}>
                    {row.map((cell) => {
                      const tier = tierOf(cell.row, cell.col, size);
                      const key = `${cell.row}:${cell.col}`;
                      const image = cell.name ? images[cell.name] : null;
                      const imageUrl = image?.thumbnail_url || image?.image_url;
                      return (
                        <BoardSlot
                          key={key}
                          name={cell.name}
                          row={cell.row}
                          col={cell.col}
                          tier={tier}
                          points={pointsOf(cell.row, cell.col, size)}
                          hue={layout === "square" ? tierHue(tier, size) : null}
                          matched={matchKeys.has(key)}
                          pulse={highlight === key}
                          heldName={cell.name ? "" : held?.name ?? ""}
                          imageUrl={assetUrl(imageUrl) || ""}
                          onPlace={onSlotPlace}
                          onOpen={onSlotOpen}
                          onDown={onSlotDown}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </ZoomPanViewport>
        </div>
        <aside className="edit-todo-tray edit-jump-target" id="edit-todo" data-drop="todo">
          {held && <div className="selection-bar"><strong>{held.name}</strong><button type="button" onClick={() => sendToTodo(held.from)}>Send to TODO</button><button type="button" onClick={() => setModalName(held.name)}>Image options…</button><button type="button" onClick={() => setHeld(null)}>Clear</button></div>}
          <input
            className="todo-tray-search"
            value={todoSearch}
            onChange={(event) => setTodoSearch(event.target.value)}
            placeholder="Filter TODOs…"
            aria-label="Filter TODO cards"
          />
          <TodoSection
            todos={todoMatches || []}
            selected={[]}
            onAdd={addCard}
            onRoll={() => undefined}
            variant="tray"
            renderCard={(name) => (
              <button
                type="button"
                className={`todo-tray-card ${highlight === `todo:${name}` ? "destination-pulse" : ""}`}
                onPointerDown={(event) => startPointer(event, { name, from: { type: "todo", name } })}
                onClick={() => setHeld({ name, from: { type: "todo", name } })}
                onDoubleClick={() => setModalName(name)}
              >
                {images[name]?.thumbnail_url || images[name]?.image_url ? <img src={assetUrl(images[name]?.thumbnail_url || images[name]?.image_url)} alt="" draggable={false} /> : null}
                <span>{cardLabel(name)}</span>
              </button>
            )}
          />
        </aside>
      </div>
      <section className="context-metrics edit-jump-target" id="edit-contexts">
        <div className="context-metrics-heading">
          <div>
            <p className="eyebrow">CONTEXT METRICS</p>
            <strong>{contextGroups.length} contexts</strong>
          </div>
          <div className="context-metrics-controls">
            <RangeFilter
              label="Cards on board"
              min={0}
              max={contextBoardCountLimit}
              step={1}
              low={contextMinCards}
              high={contextMaxCards}
              format={(value) => String(value)}
              isDefault={contextMinCards === 0 && contextMaxCards === contextBoardCountLimit}
              onLow={(value) => setContextMinCards(Math.min(value, contextMaxCards))}
              onHigh={(value) => setContextMaxCards(Math.max(value, contextMinCards))}
              onReset={() => { setContextMinCards(0); setContextMaxCards(contextBoardCountLimit); }}
              ariaMin="Minimum cards per context"
              ariaMax="Maximum cards per context"
              resetLabel="Reset cards on board range"
            />
            <RangeFilter
              label="Percentage on board"
              min={0}
              max={100}
              step={5}
              low={contextMinPercent}
              high={contextMaxPercent}
              format={(value) => `${value}%`}
              isDefault={contextMinPercent === 0 && contextMaxPercent === 100}
              onLow={(value) => setContextMinPercent(Math.min(value, contextMaxPercent))}
              onHigh={(value) => setContextMaxPercent(Math.max(value, contextMinPercent))}
              onReset={() => { setContextMinPercent(0); setContextMaxPercent(100); }}
              ariaMin="Minimum percentage of cards on board"
              ariaMax="Maximum percentage of cards on board"
              resetLabel="Reset percentage range"
            />
            <label className="context-board-filter">
              <input
                type="checkbox"
                checked={onlyContextsWithBoardCards}
                onChange={(event) => setOnlyContextsWithBoardCards(event.target.checked)}
              />
              <span>Has cards on board</span>
            </label>
            <button
                  type="button"
                  className="context-expand-all"
                  disabled={contextGroups.length === 0}
                  onClick={() => {
                    if (contextGroups.length > 0 && contextGroups.every(([context]) => expandedContexts.has(context))) collapseContexts("all");
                    else setExpandedContexts(new Set(contextGroups.map(([context]) => context)));
                  }}
                >
                  {contextGroups.length > 0 && contextGroups.every(([context]) => expandedContexts.has(context)) ? "Collapse all" : "Expand all"}
                </button>
            <div className="context-sort">
              <label>
                Sort
                <select value={contextSort.key} onChange={(event) => setContextSort({ key: event.target.value as ContextSortKey, direction: "high" })}>
                  {(Object.keys(CONTEXT_SORT_LABELS) as ContextSortKey[]).map((key) => <option key={key} value={key}>{CONTEXT_SORT_LABELS[key]}</option>)}
                </select>
              </label>
              <button
                type="button"
                className={`context-sort-direction ${contextSort.direction}`}
                aria-label={contextSort.direction === "high" ? "Sorted highest first, click to reverse" : "Sorted lowest first, click to reverse"}
                title={contextSort.direction === "high" ? "Highest first (click to reverse)" : "Lowest first (click to reverse)"}
                onClick={() => setContextSort((current) => ({ ...current, direction: current.direction === "high" ? "low" : "high" }))}
              >
                <b className="sort-arrow up">▲</b>
                <b className="sort-arrow down">▼</b>
              </button>
            </div>
            <div className="context-filter-field">
            <input
              value={contextFilter}
              onChange={(event) => setContextFilter(event.target.value)}
              placeholder="Filter contexts..."
              aria-label="Filter contexts"
            />
            {contextFilter && (
              <button
                type="button"
                className="context-filter-clear"
                aria-label="Clear context filter"
                onClick={() => setContextFilter("")}
              >
                ×
              </button>
            )}
          </div>
          </div>
        </div>
        {contextGroups.length === 0 ? (
          <p className="context-metrics-empty">No matching contexts.</p>
        ) : (
          <div className="context-groups">
            {contextGroups.map(([context, cards]) => {
              const expanded = expandedContexts.has(context);
              const onBoardCount = cards.filter((name) => draft.grid.flat().includes(name)).length;
              const todoCount = cards.length - onBoardCount;
              const boardPercentage = cards.length ? Math.round((onBoardCount / cards.length) * 100) : 0;
              const cardQuery = (contextSearch[context] || "").trim().toLowerCase();
              const visibleCards = cardQuery
                ? cards.filter((name) => (overrides[name]?.name || name.replace(/\s*\([^()]*\)\s*$/, "").trim() || name).toLowerCase().includes(cardQuery))
                : cards;
              return (
                <article className="context-group" key={context}>
                  <div className="context-group-head">
                    {renamingContext === context ? (
                      <form className="context-rename-form" onSubmit={(event) => { event.preventDefault(); void submitContextRename(context); }}>
                        <input
                          autoFocus
                          value={renameValue}
                          disabled={renameBusy}
                          onChange={(event) => { setRenameValue(event.target.value); setRenameError(""); }}
                          onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); cancelContextRename(); } }}
                          aria-label={`New name for context ${context}`}
                        />
                        <button type="submit" className="context-icon-button" disabled={renameBusy} aria-label="Save context name" title="Save context name">✓</button>
                        <button type="button" className="context-icon-button" disabled={renameBusy} onClick={cancelContextRename} aria-label="Cancel renaming" title="Cancel">×</button>
                        {renameError && <span className="context-rename-error" role="alert">{renameError}</span>}
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="context-group-toggle"
                        aria-expanded={expanded}
                        onClick={() => toggleContextGroup(context)}
                      >
                        <span className="context-group-name">
                          <strong>{context}</strong>
                          <span className="context-group-metrics">
                            <b className="context-total">{cards.length}</b>
                            <b className="context-on-board">{onBoardCount}</b>
                            <b className="context-in-todo">{todoCount}</b>
                            <b className="context-percentage">{boardPercentage}%</b>
                          </span>
                        </span>
                      </button>
                    )}
                    <div className="context-group-actions">
                      <button
                        type="button"
                        className={`context-icon-button ${contextSearchOpen.has(context) ? "active" : ""}`}
                        aria-label={`Search cards in ${context}`}
                        aria-pressed={contextSearchOpen.has(context)}
                        title="Search cards in this context"
                        onClick={() => toggleContextSearch(context)}
                      >
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.500 15.500L21 21" /></svg>
                      </button>
                      {context !== "No context" && (
                        <button
                          type="button"
                          className="context-icon-button"
                          aria-label={`Rename context ${context}`}
                          title="Rename this context for all its cards"
                          disabled={renameBusy}
                          onClick={() => startContextRename(context)}
                        >
                          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20l1-4L16.500 4.500a2.100 2.100 0 0 1 3 3L8 19z" /><path d="M14.500 6.500l3 3" /></svg>
                        </button>
                      )}
                      <button type="button" className="context-group-expander" aria-label={expanded ? `Collapse ${context}` : `Expand ${context}`} onClick={() => toggleContextGroup(context)}>{expanded ? "Collapse" : "Expand"}</button>
                    </div>
                  </div>
                  {expanded && (
                    <div className="context-card-list">
                      {contextSearchOpen.has(context) && (
                        <div className="context-card-search">
                          <input
                            autoFocus
                            value={contextSearch[context] || ""}
                            onChange={(event) => setContextSearch((current) => ({ ...current, [context]: event.target.value }))}
                            placeholder={`Search cards in ${context}…`}
                            aria-label={`Search cards in ${context}`}
                          />
                          {(contextSearch[context] || "") && (
                            <button
                              type="button"
                              className="context-filter-clear"
                              aria-label="Clear card search"
                              onClick={() => setContextSearch((current) => ({ ...current, [context]: "" }))}
                            >
                              ×
                            </button>
                          )}
                          <span className="context-card-search-count">{visibleCards.length}/{cards.length}</span>
                        </div>
                      )}
                      {visibleCards.length === 0 && <p className="context-card-search-empty">No cards match “{(contextSearch[context] || "").trim()}”.</p>}
                      {visibleCards.map((name) => {
                        const inTodo = draft.todos.includes(name);
                        const displayName = overrides[name]?.name
                          || name.replace(/\s*\([^()]*\)\s*$/, "").trim()
                          || name;
                        const image = images[name];
                        const source = image?.thumbnail_url || image?.image_url;
                        return (
                          <button type="button" className="context-card-button" key={name} onClick={() => setModalName(name)} title={name}>
                            {source ? <img src={assetUrl(source)} alt="" draggable={false} /> : <span className="context-card-placeholder" />}
                            <span className="context-card-name">{displayName}</span>
                            <b className={inTodo ? "context-card-status todo" : "context-card-status board"} aria-label={inTodo ? "In TODO" : "On board"}>
                              {inTodo ? "×" : "✓"}
                            </b>
                          </button>
                        );
                      })}
                      {activeContextAdd === context ? (
                        <form
                          className="context-add-card"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void addCardToContext(context);
                          }}
                        >
                          <input
                            autoFocus
                            value={contextCardName}
                            onChange={(event) => setContextCardName(event.target.value)}
                            placeholder="Card name"
                            aria-label={`New card name for ${context}`}
                          />
                          <div>
                            <button type="submit">Add</button>
                            <button type="button" onClick={() => {
                              setActiveContextAdd(null);
                              setContextCardName("");
                            }}>Cancel</button>
                          </div>
                        </form>
                      ) : (
                        <button
                          type="button"
                          className="context-add-card context-add-button"
                          aria-label={`Add card to ${context}`}
                          onClick={() => {
                            setActiveContextAdd(context);
                            setContextCardName("");
                          }}
                        >
                          <span>+</span>
                          <b>Add card</b>
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
      {dragging && <DragGhost name={dragging.name} imageUrl={assetUrl(images[dragging.name]?.thumbnail_url || images[dragging.name]?.image_url) || ""} pointerRef={pointerRef} ghostRef={ghostRef} />}
      {modalName && <ImageModal
        name={modalCardName(modalName)}
        context={modalCardContext(modalName)}
        isTodo={isDeleteAllowed(modalName)}
        locationLabel={modalLocationLabel}
        availableBoardSlots={modalAvailableSlots}
        onClose={() => setModalName(null)}
        onDeleted={() => deleteCard(modalName)}
        onChanged={(image) => setImages((current) => ({
          ...current,
          [modalName]: image,
        }))}
        onEdited={(name, context) => editModalCard(modalName, name, context)}
        onSendToTodo={modalPosition ? () => {
          sendToTodo({ type: "board", row: modalPosition.row, col: modalPosition.col });
          setModalName(null);
        } : undefined}
        onSendToBoard={modalInTodo ? (row, col) => {
          placeAt({ type: "todo", name: modalName }, row, col);
          setModalName(null);
        } : undefined}
      />}
      <div className="sr-only" aria-live="polite">{announcement}</div>
    </section>
  );
}
