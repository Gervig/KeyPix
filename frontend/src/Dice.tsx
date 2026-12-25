import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { API, fetchJson, getBoard, type BoardData } from "./boardApi";
import { gameConfig } from "./gameConfig";
import { RemoteImage, assetUrl, type ImageResult } from "./imageShared";
import { useSpaceKey } from "./useSpaceKey";
import { DiceCanvas, type DiceHandle } from "./dice/DiceCanvas";
import { DICE, DIE_SIDES, type DieKey } from "./dice/diceFaces";
import { diceBoard, type DiceCell } from "./dice/diceLayout";
import {
  blockContains,
  cellKey,
  cellOnLine,
  clampAnchor,
  eligibleFirstRolls,
  freeChoiceCells,
  keyToMove,
  moveAlongLine,
  moveToLineKind,
  isAvailable,
  lineCells,
  pickRandom,
  randomBoard,
  secondRollValues,
  tieredBoard,
  totalScore,
  type DiceMode,
  type Line,
} from "./dice/diceLogic";
import { isDiceMuted, playDiceRoll, setDiceMuted } from "./dice/diceSound";

type Phase = "mode" | "die" | "cut" | "play";
type Step = "roll1" | "line" | "roll2" | "free" | "done";
type Anchor = { x: number; y: number };
type DiceHighscore = { key: string; selection: string; seed?: string; score: number; cards: string[] };

const HIGHSCORE_KEY = "keypix-dice-highscores-v2";

function randomSeed() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function readHighscores(): DiceHighscore[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(HIGHSCORE_KEY) || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((entry) => entry && typeof entry.key === "string" && typeof entry.selection === "string" && Number.isFinite(entry.score) && Array.isArray(entry.cards))
      : [];
  } catch {
    return [];
  }
}

function cardLabel(name: string) {
  const match = name.match(/^(.+?)\s*\(([^()]*)\)\s*$/);
  return match ? match[1].trim() : name;
}

/** Images the grids show: a small server-side cached copy for remote images, the file itself for local uploads. */
function thumbSource(result: ImageResult | null | undefined): { thumb?: string; original?: string } {
  const original = result?.thumbnail_url || result?.image_url;
  if (!original) return {};
  if (/^https?:\/\//i.test(original)) {
    return { thumb: `${API}/api/v1/images/thumb?url=${encodeURIComponent(original)}&size=200`, original };
  }
  return { original: assetUrl(original) };
}

function CardImage({ thumb, original, alt, className }: { thumb?: string; original?: string; alt: string; className: string }) {
  const [useOriginal, setUseOriginal] = useState(false);
  useEffect(() => setUseOriginal(false), [thumb, original]);
  const source = thumb && !useOriginal ? thumb : original;
  if (!source) return <div className={`${className} dice-cell-placeholder`} />;
  return <RemoteImage source={source} alt={alt} className={className} onError={thumb && !useOriginal ? () => setUseOriginal(true) : undefined} />;
}

// Kept for the whole session, so opening the game again shows the cards immediately.
let imageCache: Record<string, ImageResult | null> = {};

/**
 * Warms the browser cache and decodes images ahead of time (a few at a time, so the page stays responsive).
 * `urgent` jumps the queue: used for the cards of the board that is about to be shown.
 */
const preloaded = new Map<string, HTMLImageElement>();
const preloadQueue: string[] = [];
let preloadActive = 0;
function pumpPreload() {
  while (preloadActive < 8 && preloadQueue.length > 0) {
    const url = preloadQueue.shift()!;
    if (preloaded.has(url)) continue;
    const image = new Image();
    image.decoding = "async";
    preloaded.set(url, image); // keeping the element alive keeps its decoded bitmap around
    preloadActive += 1;
    const done = () => { preloadActive -= 1; pumpPreload(); };
    image.onload = () => { void (image.decode?.() ?? Promise.resolve()).catch(() => undefined); done(); };
    image.onerror = () => { preloaded.delete(url); done(); };
    image.src = url;
  }
}
function preloadImages(urls: (string | undefined)[], urgent = false) {
  const fresh = urls.filter((url): url is string => Boolean(url) && !preloaded.has(url as string));
  if (urgent) preloadQueue.unshift(...fresh);
  else preloadQueue.push(...fresh);
  pumpPreload();
}

type CellViewProps = {
  x: number;
  y: number;
  name: string;
  thumb?: string;
  original?: string;
  tone: string;
  clickable: boolean;
  showName: boolean;
  onPick: (x: number, y: number) => void;
};

const DiceCellView = memo(function DiceCellView({ x, y, name, thumb, original, tone, clickable, showName, onPick }: CellViewProps) {
  return <button
    type="button"
    data-cell={cellKey(x, y)}
    disabled={!clickable}
    title={name ? cardLabel(name) : ""}
    className={`dice-cell ${tone}${clickable ? " clickable" : ""}${name ? "" : " empty"}`}
    onClick={() => onPick(x, y)}
  >
    {name ? <CardImage thumb={thumb} original={original} alt={name} className="dice-cell-image" /> : null}
    {showName && name && <span className="dice-cell-name">{cardLabel(name)}</span>}
    {tone.includes("taken") && <em className="dice-cell-check">✓</em>}
  </button>;
});

type CutCellProps = { x: number; y: number; name: string; tier: number; thumb?: string; original?: string; state: string; onHover: (x: number, y: number) => void; onPick: (x: number, y: number) => void };

const DiceCutCell = memo(function DiceCutCell({ x, y, name, tier, thumb, original, state, onHover, onPick }: CutCellProps) {
  return <button
    type="button"
    title={`${cardLabel(name)} · T${tier}`}
    className={`dice-cut-cell ${state}`}
    onMouseEnter={() => onHover(x, y)}
    onClick={() => onPick(x, y)}
  >
    {name ? <CardImage thumb={thumb} original={original} alt={name} className="dice-cell-image" /> : null}
  </button>;
});

export function Dice({ onBack }: { onBack: () => void }) {
  const config = gameConfig.dice;
  const [boardData, setBoardData] = useState<BoardData | null>(null);
  const [boardLoading, setBoardLoading] = useState(true);
  const [boardError, setBoardError] = useState("");
  const [images, setImages] = useState<Record<string, ImageResult | null>>(imageCache);

  const [phase, setPhase] = useState<Phase>("mode");
  const [mode, setMode] = useState<DiceMode>("random");
  const [die, setDie] = useState<DieKey>("d6");
  const [seed, setSeed] = useState(randomSeed);
  const [hover, setHover] = useState<Anchor | null>(null);
  const [locked, setLocked] = useState<Anchor | null>(null);
  const [muted, setMuted] = useState(isDiceMuted);
  const [highscores, setHighscores] = useState<DiceHighscore[]>(readHighscores);
  const [pickingDie, setPickingDie] = useState<DieKey | null>(null);

  const [step, setStep] = useState<Step>("roll1");
  const [roll1, setRoll1] = useState<number | null>(null);
  const [roll2, setRoll2] = useState<number | null>(null);
  const [line, setLine] = useState<Line | null>(null);
  const [picks, setPicks] = useState<DiceCell[]>([]);
  const [taken, setTaken] = useState<Set<string>>(new Set());
  const [landed, setLanded] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null); // free choice: the card the keyboard has highlighted
  const [flying, setFlying] = useState<string | null>(null);
  const [rolling, setRolling] = useState(false);
  const [hasRolled, setHasRolled] = useState(false);
  const [error, setError] = useState("");
  const [cellSize, setCellSize] = useState(48);

  const dieRef = useRef<DiceHandle>(null);
  const pickerRefs = useRef<Partial<Record<DieKey, DiceHandle | null>>>({});
  const busyRef = useRef(false);
  const timers = useRef<number[]>([]);
  const gridWrapRef = useRef<HTMLDivElement>(null);
  const n = DIE_SIDES[die];
  const grid = boardData?.grid ?? null;
  const size = grid?.length ?? 20;

  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), []);

  useEffect(() => {
    setBoardLoading(true);
    getBoard()
      .then((next) => { setBoardData(next); setBoardError(""); })
      .catch((exc) => setBoardError(exc instanceof Error ? exc.message : "Could not load the board"))
      .finally(() => setBoardLoading(false));
  }, []);

  useEffect(() => {
    if (!boardData) return;
    const queries = boardData.grid.flat().filter(Boolean);
    fetchJson<{ results?: Record<string, ImageResult | null> }>("dice-images", `${API}/api/v1/images`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries }),
    })
      .then((response) => { imageCache = response.results || {}; setImages(imageCache); })
      .catch(() => undefined);
  }, [boardData]);

  const fullBoard = useMemo(() => (grid ? diceBoard(grid) : null), [grid]);

  // The play board is derived from the settings, so changing the seed or the cut rebuilds it.
  const play = useMemo<{ cells: DiceCell[][] | null; error: string }>(() => {
    if (phase !== "play" || !grid) return { cells: null, error: "" };
    try {
      if (mode === "random") return { cells: randomBoard(grid, n, seed || "0"), error: "" };
      return { cells: tieredBoard(grid, locked ?? { x: size - 1, y: size - 1 }, n), error: "" };
    } catch (exc) {
      return { cells: null, error: exc instanceof Error ? exc.message : "Could not build the board" };
    }
  }, [phase, grid, mode, n, seed, locked, size]);
  const cells = play.cells;
  const selection = mode === "random" ? `random:${die}` : `tiered:${die}:${(locked ?? { x: size - 1, y: size - 1 }).x},${(locked ?? { x: size - 1, y: size - 1 }).y}`;
  const ended = phase === "play" && step === "done";
  const score = totalScore(picks);

  const thumbs = useMemo(() => {
    const out: Record<string, { thumb?: string; original?: string }> = {};
    for (const [name, result] of Object.entries(images)) out[name] = thumbSource(result);
    return out;
  }, [images]);
  const sourceOf = (name: string) => thumbs[name] ?? {};

  // Quietly load every card while the player is choosing a die.
  useEffect(() => {
    if (!grid || phase !== "die") return;
    preloadImages(grid.flat().filter(Boolean).map((name) => { const { thumb, original } = thumbs[name] ?? {}; return thumb || original; }));
  }, [grid, phase, thumbs]);

  // The cards are squares sized to fit the free width and height, so the page never scrolls (4 x 4 up to 20 x 20).
  // The size is only recalculated when the window or the die changes: the tray has a fixed height and the game-over
  // panel lives in the side column, so nothing during play can make the grid resize.
  useLayoutEffect(() => {
    if (phase !== "play") return;
    const wrap = gridWrapRef.current;
    if (!wrap) return;
    let lastKey = "";
    const compute = () => {
      const width = wrap.clientWidth;
      const top = wrap.getBoundingClientRect().top + window.scrollY;
      const key = `${width}|${Math.round(top)}|${window.innerHeight}|${n}`;
      if (key === lastKey) return;
      lastKey = key;
      const height = window.innerHeight - top - 22;
      const gaps = 3 * n;
      const byHeight = Math.floor((height - 26 - gaps) / n);
      const byWidth = Math.floor((width - 30 - gaps) / n);
      const side = Math.max(14, Math.min(200, byHeight, byWidth));
      setCellSize(side);
      // One-off safety check after the browser laid it out; it never runs again for the same window size.
      window.requestAnimationFrame(() => {
        const over = document.documentElement.scrollHeight - window.innerHeight;
        if (over > 0) setCellSize((current) => Math.max(14, current - Math.ceil(over / (n + 1))));
      });
    };
    compute();
    window.addEventListener("resize", compute);
    void document.fonts?.ready.then(compute);
    return () => window.removeEventListener("resize", compute);
  }, [phase, n]);

  function resetPlay() {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    busyRef.current = false;
    setStep("roll1");
    setRoll1(null);
    setRoll2(null);
    setLine(null);
    setPicks([]);
    setTaken(new Set());
    setLanded(null);
    setCursor(null);
    setFlying(null);
    setRolling(false);
    setHasRolled(false);
    setError("");
  }

  function startGame(nextDie: DieKey, anchor: Anchor | null, nextSeed?: string) {
    resetPlay();
    setDie(nextDie);
    setLocked(anchor);
    if (nextSeed) setSeed(nextSeed);
    setPhase("play");
  }

  /** While the die is rolling: load the images the next screen will show. */
  function warmUp(next: DieKey) {
    if (!grid) return;
    const sources = (names: string[]) => names.map((name) => { const { thumb, original } = sourceOf(name); return thumb || original; });
    if (mode === "random") {
      try { preloadImages(sources(randomBoard(grid, DIE_SIDES[next], seed || "0").flat().map((cell) => cell.name)), true); } catch { /* shown as an error later */ }
    } else if (DIE_SIDES[next] === size) {
      preloadImages(sources(grid.flat().filter(Boolean)), true);
    } else {
      preloadImages(sources(grid.flat().filter(Boolean)), true); // the cut screen shows the whole board
    }
  }

  async function chooseDie(next: DieKey) {
    if (pickingDie) return;
    setPickingDie(next);
    warmUp(next);
    playDiceRoll(900);
    await pickerRefs.current[next]?.roll(1 + Math.floor(Math.random() * DIE_SIDES[next]), 900);
    setPickingDie(null);
    setDie(next);
    setHover(null);
    setLocked(null);
    if (mode === "random") startGame(next, null);
    else if (DIE_SIDES[next] === size) startGame(next, { x: size - 1, y: size - 1 }); // d20: the full grid, no cut
    else { resetPlay(); setPhase("cut"); }
  }

  function submitCut() {
    if (locked) startGame(die, locked);
  }

  function newGame() {
    if (mode === "random") startGame(die, null, randomSeed());
    else startGame(die, locked); // same die and same cut: only the back button leads to the selection screens
  }

  function changeSeed(value: string) {
    const next = value.replace(/[^0-9]/g, "").slice(0, 12);
    setSeed(next);
    if (phase === "play") resetPlay();
  }

  function back() {
    resetPlay();
    if (phase === "play") setPhase(mode === "tiered" && n !== size ? "cut" : "die");
    else if (phase === "cut") setPhase("die");
    else if (phase === "die") setPhase("mode");
    else onBack();
  }

  function finish(finalPicks: DiceCell[]) {
    setStep("done");
    const finalScore = totalScore(finalPicks);
    // A high score only counts against the same selection: mode, die and (tiered) the same cut.
    const entry: DiceHighscore = {
      key: `${selection}|${mode === "random" ? seed : Date.now()}`,
      selection,
      seed: mode === "random" ? seed : undefined,
      score: finalScore,
      cards: finalPicks.map((card) => card.name),
    };
    setHighscores((current) => {
      const previous = current.find((item) => item.key === entry.key);
      if (previous && previous.score >= finalScore) return current;
      const others = current.filter((item) => item.key !== entry.key);
      const same = [...others.filter((item) => item.selection === selection), entry].sort((x, y) => y.score - x.score).slice(0, config.highscoresKept);
      const next = [...others.filter((item) => item.selection !== selection), ...same];
      try { sessionStorage.setItem(HIGHSCORE_KEY, JSON.stringify(next)); } catch { /* optional */ }
      return next;
    });
  }

  /** The card grows in the middle of the screen, then shrinks into its slot in the list. */
  async function flyCard(key: string, slot: number, name: string) {
    const from = document.querySelector(`[data-cell="${key}"]`)?.getBoundingClientRect();
    const to = document.querySelector(`[data-slot="${slot}"]`)?.getBoundingClientRect();
    if (!from || !to || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const { thumb, original } = sourceOf(name);
    const element = document.createElement("div");
    element.className = "dice-fly";
    const picture = document.createElement("img");
    picture.src = thumb || original || "";
    picture.alt = "";
    const label = document.createElement("span");
    label.textContent = cardLabel(name);
    element.append(picture, label);
    document.body.appendChild(element);
    const big = Math.min(340, window.innerWidth * 0.6, window.innerHeight * 0.5);
    const centerLeft = window.innerWidth / 2 - big / 2;
    const centerTop = window.innerHeight / 2 - big / 2 - 20;
    const box = (rect: { left: number; top: number; width: number; height: number }) => ({
      left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
    });
    const slotImage = { left: to.left + 6, top: to.top + 6, width: Math.min(42, to.height - 12), height: Math.min(42, to.height - 12) };
    try {
      await element.animate([
        { ...box(from), opacity: 1, offset: 0 },
        { ...box({ left: centerLeft, top: centerTop, width: big, height: big }), opacity: 1, offset: 0.36, easing: "ease-in-out" },
        { ...box({ left: centerLeft, top: centerTop, width: big, height: big }), opacity: 1, offset: 0.62 },
        { ...box(slotImage), opacity: 0.9, offset: 1 },
      ], { duration: config.flyMs, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" }).finished;
    } catch { /* animation cancelled */ }
    element.remove();
  }

  async function takeCard(x: number, y: number) {
    if (!cells) return;
    const card = cells[y][x];
    const key = cellKey(x, y);
    setCursor(null);
    setLanded(key);
    setFlying(key);
    await flyCard(key, picks.length, card.name);
    const nextPicks = [...picks, card];
    setPicks(nextPicks);
    setTaken((current) => new Set(current).add(key));
    setFlying(null);
    setLanded(null);
    if (nextPicks.length >= config.picks) {
      busyRef.current = false;
      finish(nextPicks);
      return;
    }
    const id = window.setTimeout(() => {
      setStep("roll1");
      setRoll1(null);
      setRoll2(null);
      setLine(null);
      busyRef.current = false;
    }, config.revealMs);
    timers.current.push(id);
  }

  async function rollDie() {
    if (!cells || busyRef.current || (step !== "roll1" && step !== "roll2")) return;
    const values = step === "roll1"
      ? eligibleFirstRolls(cells, taken)
      : secondRollValues(n);
    if (values.length === 0) {
      if (picks.length > 0) finish(picks);
      else setError("No card can be picked on this board.");
      return;
    }
    const value = pickRandom(values);
    busyRef.current = true;
    setRolling(true);
    setHasRolled(true);
    playDiceRoll(config.rollMs);
    await dieRef.current?.roll(value, config.rollMs);
    setRolling(false);
    if (step === "roll1") {
      setRoll1(value);
      setStep("line");
      busyRef.current = false;
      return;
    }
    setRoll2(value);
    const spot = cellOnLine(line!, value);
    if (isAvailable(cells, taken, spot.x, spot.y)) {
      await takeCard(spot.x, spot.y);
      return;
    }
    // The die picked a card that is already yours: free choice on the same row or column.
    if (freeChoiceCells(cells, taken, line!).length === 0) {
      busyRef.current = false;
      finish(picks);
      return;
    }
    setLanded(cellKey(spot.x, spot.y));
    setCursor({ x: spot.x, y: spot.y }); // the keyboard starts on the card you rolled twice
    setStep("free");
    busyRef.current = false;
  }

  function selectLine(kind: "row" | "column") {
    if (step !== "line" || roll1 === null || !cells) return;
    if (lineCells(cells, taken, roll1, kind).length === 0) return;
    setLine({ kind, index: roll1 - 1 });
    setStep("roll2");
  }

  /** Space in the free choice: take the highlighted card (nothing happens while it is still the one you already own). */
  function takeCursorCard() {
    if (!cells || !line || !cursor || busyRef.current) return;
    if (!freeChoiceCells(cells, taken, line).some((spot) => spot.x === cursor.x && spot.y === cursor.y)) return;
    busyRef.current = true;
    void takeCard(cursor.x, cursor.y);
  }

  function pickCell(x: number, y: number) {
    if (!cells || busyRef.current) return;
    if (step === "line" && roll1 !== null) {
      selectLine(x === roll1 - 1 ? "column" : "row");
    } else if (step === "free" && line && freeChoiceCells(cells, taken, line).some((spot) => spot.x === x && spot.y === y)) {
      busyRef.current = true;
      void takeCard(x, y);
    }
  }

  function pickCutCell(x: number, y: number) {
    setLocked(clampAnchor(x, y, n, size));
  }

  function hoverCutCell(x: number, y: number) {
    if (!locked) setHover({ x, y });
  }

  // Cells are memoized: they get stable handlers that read the latest state through a ref.
  const latest = useRef({ pickCell, pickCutCell, hoverCutCell });
  latest.current = { pickCell, pickCutCell, hoverCutCell };
  const stable = useRef({
    pickCell: (x: number, y: number) => latest.current.pickCell(x, y),
    pickCutCell: (x: number, y: number) => latest.current.pickCutCell(x, y),
    hoverCutCell: (x: number, y: number) => latest.current.hoverCutCell(x, y),
  }).current;

  function toggleMute() {
    setDiceMuted(!muted);
    setMuted(!muted);
  }

  // WASD / arrow keys: after the first roll horizontal = row, vertical = column; in the free choice they move along the line.
  const keyboard = useRef({ onMove: (_move: ReturnType<typeof keyToMove> & string) => {}, active: false });
  keyboard.current = {
    active: phase === "play" && Boolean(cells) && !ended && !rolling && (step === "line" || step === "free"),
    onMove: (move) => {
      if (!cells || busyRef.current) return;
      if (step === "line") selectLine(moveToLineKind(move));
      else if (step === "free" && line && cursor) setCursor(moveAlongLine(cells, taken, line, cursor, move));
    },
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!keyboard.current.active || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.matches("input, textarea, select") || target.isContentEditable)) return;
      const move = keyToMove(event.key);
      if (!move) return;
      event.preventDefault(); // the arrow keys must not scroll the page while playing
      keyboard.current.onMove(move);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useSpaceKey(
    phase === "cut"
      ? locked ? submitCut : null
      : phase === "play" && cells
        ? ended ? newGame : step === "roll1" || step === "roll2" ? () => void rollDie() : step === "free" ? takeCursorCard : () => undefined
        : null,
    { phase: `${phase}${ended ? "-end" : ""}`, armDelayMs: ended ? 600 : 0 },
  );

  const visibleHighscores = highscores
    .filter((entry) => entry.selection === selection)
    .sort((a, b) => b.score - a.score)
    .slice(0, config.highscoresKept);

  const heading = <div className="dice-heading">
    <div className="dice-title">
      <button type="button" className="back-button" onClick={back}>{phase === "mode" ? "← All games" : "← Back"}</button>
      <h1>Dice <em>roll for it.</em></h1>
    </div>
    <div className="dice-heading-tools">
      {mode === "random" && phase !== "mode" && <div className="maze-seed-bar">
        <label>SEED<input value={seed} onChange={(event) => changeSeed(event.target.value)} /></label>
        <button type="button" onClick={() => { const next = randomSeed(); setSeed(next); if (phase === "play") resetPlay(); }} aria-label="Generate new dice seed">↻</button>
      </div>}
      <button type="button" className="dice-mute" onClick={toggleMute} aria-label={muted ? "Unmute dice sounds" : "Mute dice sounds"} title={muted ? "Sound off" : "Sound on"}>{muted ? "🔇" : "🔊"}</button>
    </div>
  </div>;

  let body;
  if (boardLoading) body = <p className="empty-result" role="status">Loading board...</p>;
  else if (boardError || !grid || !fullBoard) body = <div className="market-error"><p className="eyebrow">BOARD ERROR</p><strong>{boardError || "No board"}</strong></div>;
  else if (phase === "mode") {
    body = <div className="mode-grid dice-mode-grid">
      <button type="button" className="mode-card" onClick={() => { setMode("random"); setPhase("die"); }}>
        <span>Random</span><h2>Seeded cards</h2><p>Completely random cards from the whole board, with a seed you can share and replay.</p>
      </button>
      <button type="button" className="mode-card" onClick={() => { setMode("tiered"); setPhase("die"); }}>
        <span>Tiered</span><h2>Keep the tiers</h2><p>Cut an n × n block out of the square board and play it with the tiers intact.</p>
      </button>
    </div>;
  } else if (phase === "die") {
    body = <>
      <p className="dice-hint centered">Pick a die. The sides decide the grid: d4 is 4 × 4 ... d20 is 20 × 20.</p>
      <div className="dice-picker">
        {DICE.map((key) => <button
          type="button"
          key={key}
          className={`dice-pick${pickingDie === key ? " rolling" : ""}`}
          disabled={Boolean(pickingDie)}
          onClick={() => void chooseDie(key)}
        >
          <DiceCanvas ref={(handle) => { pickerRefs.current[key] = handle; }} die={key} idle={pickingDie !== key} className="dice-pick-canvas" />
          <strong>{key}</strong>
          <span>
          {DIE_SIDES[key] === 10 ? (
            <>
              {DIE_SIDES[key]} × {DIE_SIDES[key]} grid
              <br />
              Yes I know it&apos;s a d100, fight me!
            </>
          ) : (
            `${DIE_SIDES[key]} × ${DIE_SIDES[key]} grid`
          )}
        </span>
        </button>)}
      </div>
    </>;
  } else if (phase === "cut") {
    const active = locked ?? hover;
    const anchor = clampAnchor(active?.x ?? size - 1, active?.y ?? size - 1, n, size);
    const bestTier = active ? fullBoard[anchor.y][anchor.x].tier : null;
    const worstTier = active ? fullBoard[anchor.y - n + 1][anchor.x - n + 1].tier : null;
    body = <div className="dice-cut">
      <div className="dice-cut-bar">
        <p className="dice-hint">
          Move over the board to place the {n} × {n} block. The hovered card is its bottom-right corner (the best tier you want). Click to lock, click again to move it.
        </p>
        <div className="dice-cut-actions">
          <span>{active && bestTier !== null ? `Tiers ${bestTier} – ${worstTier}` : "No selection"}</span>
          <button type="button" className="dice-primary" disabled={!locked} onClick={submitCut}>Start game <kbd className="key-hint">Space</kbd></button>
        </div>
      </div>
      <div className="dice-cut-grid" style={{ "--size": size } as CSSProperties} onMouseLeave={() => { if (!locked) setHover(null); }}>
        {fullBoard.flatMap((row, y) => row.map((cell, x) => {
          const inside = active ? blockContains(anchor, n, x, y) : false;
          const isAnchor = Boolean(active) && anchor.x === x && anchor.y === y;
          const state = `${inside ? "inside " : ""}${isAnchor ? "anchor " : ""}${locked ? "locked " : ""}${active && !inside ? "outside" : ""}`;
          const { thumb, original } = sourceOf(cell.name);
          return <DiceCutCell key={cellKey(x, y)} x={x} y={y} name={cell.name} tier={cell.tier} thumb={thumb} original={original} state={state} onHover={stable.hoverCutCell} onPick={stable.pickCutCell} />;
        }))}
      </div>
    </div>;
  } else if (play.error || !cells) {
    body = <div className="market-error"><p className="eyebrow">DICE ERROR</p><strong>{play.error || "No board"}</strong></div>;
  } else {
    const index = roll1 !== null ? roll1 - 1 : -1;
    const lineOptions = step === "line" && roll1 !== null ? lineCells(cells, taken, roll1, "both") : [];
    const freeOptions = step === "free" && line ? freeChoiceCells(cells, taken, line) : [];
    const clickableKeys = new Set([...lineOptions, ...freeOptions].map((spot) => cellKey(spot.x, spot.y)));
    const columnPickable = step === "line" && lineOptions.some((spot) => spot.kind === "column");
    const rowPickable = step === "line" && lineOptions.some((spot) => spot.kind === "row");
    const prompt = ended
      ? "Game over"
      : step === "roll1" ? `Roll to light up a column and a row (pick ${picks.length + 1} of ${config.picks})`
      : step === "line" ? `Rolled ${roll1}. Click a card, or the number, in column ${roll1} or row ${roll1}. Or press A / D / ← / → for the row, W / S / ↑ / ↓ for the column`
      : step === "free" ? `Rolled ${roll2}: you already own that card. Free choice on ${line?.kind} ${(line?.index ?? 0) + 1}: click a card, or move along the ${line?.kind} with ${line?.kind === "row" ? "A / D / ← / →" : "W / S / ↑ / ↓"} and press Space`
      : flying ? "Your card"
      : `Roll again to pick a card on ${line?.kind} ${(line?.index ?? 0) + 1}`;

    const headTone = (kind: "column" | "row", position: number) => {
      const chosen = line?.kind === kind && line.index === position;
      const rolled = step === "line" && position === index;
      return rolled || ((step === "roll2" || step === "free") && chosen) ? " on" : "";
    };

    body = <div className="dice-play" style={{ "--n": n, "--cell": `${cellSize}px` } as CSSProperties}>
      <div className="dice-main">
        <div className="dice-grid-wrap" ref={gridWrapRef}>
          <div className="dice-grid">
            <div className="dice-head dice-corner" />
            {Array.from({ length: n }, (_, x) => {
              const pickable = columnPickable && x === index;
              return <button type="button" key={`c${x}`} className={`dice-head col${headTone("column", x)}${pickable ? " pickable" : ""}`} disabled={!pickable} onClick={() => selectLine("column")}>{x + 1}</button>;
            })}
            {cells.flatMap((row, y) => [
              <button type="button" key={`r${y}`} className={`dice-head row${headTone("row", y)}${rowPickable && y === index ? " pickable" : ""}`} disabled={!(rowPickable && y === index)} onClick={() => selectLine("row")}>{y + 1}</button>,
              ...row.map((cell, x) => {
                const key = cellKey(x, y);
                const isTaken = taken.has(key);
                let tone = "";
                if (step === "line") {
                  const onCol = x === index, onRow = y === index;
                  tone = onCol && onRow ? "mix" : onCol ? "col" : onRow ? "row" : "faded";
                } else if ((step === "roll2" || step === "free") && line) {
                  const onLine = line.kind === "column" ? x === line.index : y === line.index;
                  tone = onLine ? (line.kind === "column" ? "col" : "row") : "faded";
                } else if (step === "done") {
                  tone = "faded";
                }
                if (isTaken) tone += " taken";
                if (landed === key) tone += flying === key ? " picked" : " landed";
                if (step === "free" && cursor && cursor.x === x && cursor.y === y) tone += " cursor";
                const { thumb, original } = sourceOf(cell.name);
                return <DiceCellView
                  key={key}
                  x={x}
                  y={y}
                  name={cell.name}
                  thumb={thumb}
                  original={original}
                  tone={tone}
                  clickable={clickableKeys.has(key)}
                  showName={n <= 8 && cellSize >= 70}
                  onPick={stable.pickCell}
                />;
              }),
            ])}
          </div>
        </div>
      </div>

      <aside className="dice-side">
        <p className="dice-prompt" aria-live="polite">{prompt}</p>
        <button type="button" className="dice-stage" onClick={() => void rollDie()} disabled={rolling || ended || (step !== "roll1" && step !== "roll2")} aria-label={`Roll the ${die}`}>
          <DiceCanvas ref={dieRef} die={die} idle={!hasRolled} className="dice-stage-canvas" />
        </button>
        {ended ? <div className="game-end-panel dice-end">
          <div><p className="eyebrow">GAME OVER</p><strong>{score}</strong><span> points</span></div>
          <button type="button" className="dice-primary" onClick={newGame}>Play again ↻ <kbd className="key-hint">Space</kbd></button>
        </div> : <>
        <div className="dice-rolls">
          <div><small>Roll 1</small><b className="col-text">{roll1 ?? "–"}</b></div>
          <div><small>Roll 2</small><b className="row-text">{roll2 ?? "–"}</b></div>
        </div>
        <button type="button" className="dice-primary" onClick={() => void rollDie()} disabled={rolling || ended || (step !== "roll1" && step !== "roll2")}>
          {rolling ? "Rolling…" : "Roll"} <kbd className="key-hint">Space</kbd>
        </button>
        </>}
      <div className="dice-tray">
        <div className="dice-picks">
          <div className="dice-picks-head"><p className="eyebrow">YOUR CARDS</p><strong>{score} <small>pts</small></strong></div>
          <div className="dice-pick-slots">
            {Array.from({ length: config.picks }, (_, slot) => {
              const card = picks[slot];
              const { thumb, original } = card ? sourceOf(card.name) : {};
              return <div className={`dice-slot${card ? " filled" : ""}`} data-slot={slot} key={slot}>
                {card ? <>
                  <span className="dice-slot-image"><CardImage thumb={thumb} original={original} alt={card.name} className="dice-cell-image" /></span>
                  <span className="dice-slot-text"><b>{cardLabel(card.name)}</b><small>T{card.tier} · {card.points} pts</small></span>
                </> : <span className="dice-slot-empty">{slot + 1}</span>}
              </div>;
            })}
          </div>
        </div>
        <div className="dice-scores">
          <p className="eyebrow">SESSION HIGHSCORE · {mode.toUpperCase()} · {die}</p>
          {visibleHighscores.length === 0 ? <p className="empty-result">No scores yet.</p> : visibleHighscores.map((entry, rank) => <div className="dice-score-row" key={entry.key}>
            <span className="dice-score-rank">#{rank + 1}</span>
            {entry.seed && <span className="dice-score-seed">seed {entry.seed}</span>}
            <span className="dice-mini-row">{entry.cards.map((name, i) => {
              const { thumb, original } = sourceOf(name);
              return <span className="dice-mini" key={`${name}-${i}`} title={cardLabel(name)}><CardImage thumb={thumb} original={original} alt={name} className="dice-cell-image" /></span>;
            })}</span>
            <b>{entry.score} pts</b>
          </div>)}
        </div>
      </div>
        {error && <p className="empty-result" role="alert">{error}</p>}
      </aside>
    </div>;
  }

  return <section className="dice-page">
    {heading}
    {body}
  </section>;
}
