import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { API, composeCardName, fetchJson, useBoard } from "./boardApi";
import { applyMove, diffMoves, pointsOf, slotRef, tierOf, type BoardState } from "./boardLayout";
import { gameConfig } from "./gameConfig";
import { RemoteImage, assetUrl, type ImageResult } from "./imageShared";
import { ImageModal } from "./main";
import { isSubHuman, pushSample, sampleFor, shouldLockOut, type MashSample } from "./mashGuard";
import { useSpaceKey } from "./useSpaceKey";
import {
  drawPair,
  type VersusMode,
  findCard,
  isCorrect,
  outcomeOf,
  scoreFor,
  snapshotCards,
  timedPoints,
  type Guess,
  type Outcome,
  type VersusCard,
} from "./versusLogic";

type HistoryEntry = {
  id: number;
  left: string;
  right: string;
  guess: Guess;
  correct: boolean;
  actual: Outcome;
  edited?: boolean;
};

type Highscore = { seed: string; score: number; mode: VersusMode };
const HIGHSCORE_KEY = "keypix-versus-highscores";

function randomSeed() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function playGuessSound(correct: boolean) {
  try {
    const AudioContextClass = window.AudioContext
      || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const volume = context.createGain();
    volume.gain.setValueAtTime(correct ? 0.055 : 0.035, context.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, context.currentTime + (correct ? 0.22 : 0.18));
    volume.connect(context.destination);

    if (correct) {
      const notes = [660, 880];
      notes.forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, context.currentTime + index * 0.07);
        oscillator.connect(volume);
        oscillator.start(context.currentTime + index * 0.07);
        oscillator.stop(context.currentTime + index * 0.07 + 0.12);
      });
    } else {
      const oscillator = context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(150, context.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(110, context.currentTime + 0.16);
      oscillator.connect(volume);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.16);
    }
    window.setTimeout(() => void context.close(), 300);
  } catch {
    // Audio is optional; the visual result remains available.
  }
}

function readHighscores(): Highscore[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(HIGHSCORE_KEY) || "[]");
    return Array.isArray(parsed)
      ? parsed
        .filter((entry) => entry && typeof entry.seed === "string" && Number.isFinite(entry.score))
        .map((entry) => ({ ...entry, mode: entry.mode === "shuffle" || entry.mode === "timed" ? entry.mode : "balanced" }))
      : [];
  } catch {
    return [];
  }
}

function modeLabel(mode: VersusMode) {
  return mode === "shuffle" ? "Shuffle" : mode === "timed" ? "Timed" : "Balanced";
}

function formatTime(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function symbolOf(outcome: Guess | Outcome) {
  return outcome === "left" ? ">" : outcome === "equal" ? "=" : "<";
}

function cardText(name: string) {
  const match = name.match(/^(.+?)\s*\(([^()]*)\)\s*$/);
  return match ? { name: match[1].trim(), context: match[2].trim() } : { name, context: "" };
}

function keyForCard(card: VersusCard) {
  return `${card.row}:${card.col}`;
}

function VersusFixModal({
  board,
  left,
  right,
  guess,
  images,
  onClose,
  onSaved,
  saveLayout,
  reload,
}: {
  board: BoardState & { revision: number };
  left: string;
  right: string;
  guess: Guess;
  images: Record<string, ImageResult | null>;
  onClose: () => void;
  onSaved: (draft: BoardState) => void;
  saveLayout: (grid: string[][], todos: string[], baseRevision: number) => Promise<BoardState>;
  reload: () => Promise<void>;
}) {
  const size = board.grid.length;
  const leftLive = findCard(board.grid, left);
  const rightLive = findCard(board.grid, right);
  const leftTier = leftLive ? tierOf(leftLive.row, leftLive.col, size) : null;
  const rightTier = rightLive ? tierOf(rightLive.row, rightLive.col, size) : null;
  const tiers = guess === "equal"
    ? (() => {
        const values = [leftTier, rightTier].filter((tier): tier is number => tier !== null);
        if (values.length === 0) return [];
        const low = Math.max(1, Math.min(...values));
        const high = Math.max(...values);
        return [Math.min(low, high), Math.max(low, high)].filter((tier, index, all) => all.indexOf(tier) === index).sort((a, b) => a - b);
      })()
    : (() => {
        const shared = leftTier || rightTier || 1;
        return [...new Set([shared - 1, shared, shared + 1])]
          .filter((tier) => tier >= 1 && tier <= 2 * (size - 1) + 1)
          .sort((a, b) => a - b);
      })();

  const [draft, setDraft] = useState<BoardState>(() => ({
    grid: board.grid.map((row) => row.slice()),
    todos: board.todos.slice(),
  }));
  const [selected, setSelected] = useState<{ row: number; col: number } | null>(null);
  const [review, setReview] = useState(false);
  const [undoStack, setUndoStack] = useState<BoardState[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const draftLeft = findCard(draft.grid, left);
  const draftRight = findCard(draft.grid, right);
  const sameTier = draftLeft && draftRight
    ? tierOf(draftLeft.row, draftLeft.col, size) === tierOf(draftRight.row, draftRight.col, size)
    : false;
  const differs = JSON.stringify(draft.grid) !== JSON.stringify(board.grid);
  const changes = diffMoves(board, draft);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function place(from: { row: number; col: number }, toRow: number, toCol: number) {
    setSelected(null);
    if (from.row === toRow && from.col === toCol) return;
    setUndoStack((stack) => [...stack, {
      grid: draft.grid.map((row) => row.slice()),
      todos: draft.todos.slice(),
    }]);
    const next = applyMove(draft, { type: "board", row: from.row, col: from.col }, { type: "board", row: toRow, col: toCol });
    setDraft(next);
  }

  function undoDraft() {
    const previous = undoStack[undoStack.length - 1];
    if (!previous) return;
    setDraft({ grid: previous.grid.map((row) => row.slice()), todos: previous.todos.slice() });
    setUndoStack((stack) => stack.slice(0, -1));
  }

  function clickSlot(row: number, col: number) {
    if (selected) {
      place(selected, row, col);
    } else if (draft.grid[row][col]) {
      setSelected({ row, col });
    }
  }

  function nativeDrop(event: DragEvent<HTMLButtonElement>, row: number, col: number) {
    event.preventDefault();
    const value = event.dataTransfer.getData("text/plain");
    if (!value) return;
    const [fromRow, fromCol] = value.split(":").map(Number);
    place({ row: fromRow, col: fromCol }, row, col);
  }

  async function finishSave() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const next = await saveLayout(draft.grid, draft.todos, board.revision);
      onSaved(next as BoardState);
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save the board";
      if (message.toLowerCase().includes("409") || message.toLowerCase().includes("stale")) {
        setError("Board changed elsewhere. Reload and try again.");
      } else {
        setError(message);
      }
    } finally {
      setSaving(false);
    }
  }

  return <div className="versus-modal-backdrop" role="presentation" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section className="versus-fix-modal" role="dialog" aria-modal="true" aria-label="Fix card tiers">
      <header className="versus-modal-header">
        <div><p className="eyebrow">FIX TIERS</p><h2>{review ? "Review changes" : "Arrange the cards"}</h2></div>
        <button type="button" className="versus-modal-close" onClick={onClose} aria-label="Close fix window">×</button>
      </header>
      {error && <div className="versus-save-error" role="alert">
        <span>{error}</span>
        {error.startsWith("Board changed elsewhere") && <button type="button" onClick={async () => { await reload(); setError(""); }}>Reload</button>}
      </div>}
      {!review ? <>
        <div className="versus-tier-rows">
          {[...tiers].sort((a, b) => a - b).map((tier) => (
            <section className="versus-tier-row" key={tier}>
              <strong>Tier {tier} · {pointsOf(...gridPositionForTier(board.grid, tier, size, 0), size)} pts</strong>
              <div className="versus-tier-cards">
                {draft.grid.flatMap((row, rowIndex) => row.map((name, colIndex) => ({ name, rowIndex, colIndex }))
                  .filter((slot) => slot.name && tierOf(slot.rowIndex, slot.colIndex, size) === tier)
                  .map((slot) => {
                    const draftName = draft.grid[slot.rowIndex]?.[slot.colIndex];
                    if (!draftName) return null;
                    const isLeft = draftName === left;
                    const isRight = draftName === right;
                    return <button
                      type="button"
                      key={`${slot.rowIndex}:${slot.colIndex}:${draftName}`}
                      data-slot
                      data-row={slot.rowIndex}
                      data-col={slot.colIndex}
                      draggable
                      onDragStart={(event) => event.dataTransfer.setData("text/plain", `${slot.rowIndex}:${slot.colIndex}`)}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => nativeDrop(event, slot.rowIndex, slot.colIndex)}
                      onClick={() => clickSlot(slot.rowIndex, slot.colIndex)}
                      className={`versus-fix-card ${selected?.row === slot.rowIndex && selected?.col === slot.colIndex ? "selected" : ""} ${isLeft ? "left" : ""} ${isRight ? "right" : ""}`}
                    >
                      {isLeft && <b>L</b>}{isRight && <b>R</b>}
                      {(() => {
                        const source = assetUrl(images?.[draftName]?.thumbnail_url || images?.[draftName]?.image_url);
                        return source
                          ? <RemoteImage source={source} alt={draftName} className="versus-fix-card-image" />
                          : <div className="versus-fix-card-image versus-fix-card-loading">Loading</div>;
                      })()}
                      <span>{draftName}</span>
                    </button>;
                  }))}
                {draftEmptySlotsAtTier(draft.grid, tier, size).map((slot) => <button
                  type="button"
                  key={`empty:${slot.row}:${slot.col}`}
                  data-slot
                  data-row={slot.row}
                  data-col={slot.col}
                  onClick={() => selected && place(selected, slot.row, slot.col)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => nativeDrop(event, slot.row, slot.col)}
                  className="versus-fix-card empty"
                  aria-label={`Empty tier ${tier} slot`}
                />)}
              </div>
            </section>
          ))}
        </div>
        <p className={`versus-tier-status ${sameTier ? "same" : ""}`}>
          {guess === "equal"
            ? sameTier ? "Same tier ✓" : "Different tiers"
            : sameTier ? "Same tier ✓" : "Different tiers"}
        </p>
        <div className="versus-modal-actions">
          <button type="button" onClick={() => {
            setDraft({ grid: board.grid.map((row) => row.slice()), todos: board.todos.slice() });
            setUndoStack([]);
            setSelected(null);
          }}>Reset</button>
          <button type="button" onClick={undoDraft} disabled={undoStack.length === 0}>Undo</button>
          <button type="button" disabled={!differs} onClick={() => setReview(true)}>Finish</button>
          <button type="button" onClick={onClose}>Cancel</button>
        </div>
      </> : <>
        <div className="versus-review-list">
          {changes.length === 0
            ? <p className="empty-result">No card moves.</p>
            : changes.map((change) => <div key={`${change.card}-${change.from}-${change.to}`}>
                <strong>{change.card}</strong>
                <span>{change.from} → {change.to}</span>
                <b>{change.pointsDelta >= 0 ? "+" : ""}{change.pointsDelta} pts</b>
              </div>)}
        </div>
        <div className="versus-modal-actions">
          <button type="button" onClick={() => setReview(false)} disabled={saving}>Back</button>
          <button type="button" className="confirm" onClick={finishSave} disabled={saving || !differs}>{saving ? "Saving..." : "Confirm"}</button>
        </div>
      </>}
    </section>
  </div>;
}

function gridPositionForTier(grid: string[][], tier: number, size: number, offset: number): [number, number] {
  let index = 0;
  for (let row = 0; row < grid.length; row += 1) {
    for (let col = 0; col < grid[row].length; col += 1) {
      if (tierOf(row, col, size) === tier) {
        if (index === offset) return [row, col];
        index += 1;
      }
    }
  }
  return [0, 0];
}

function draftEmptySlotsAtTier(grid: string[][], tier: number, size: number) {
  const slots: Array<{ row: number; col: number }> = [];
  for (let row = 0; row < grid.length; row += 1) {
    for (let col = 0; col < grid[row].length; col += 1) {
      if (!grid[row][col] && tierOf(row, col, size) === tier) slots.push({ row, col });
    }
  }
  return slots;
}

export function Versus({ onBack }: { onBack: () => void }) {
  const boardApi = useBoard();
  const board = boardApi.board;
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [mode, setMode] = useState<VersusMode>(gameConfig.versus.defaultMode);
  const [seedField, setSeedField] = useState(randomSeed);
  const [activeSeed, setActiveSeed] = useState(seedField);
  const [snapshot, setSnapshot] = useState<VersusCard[]>([]);
  const [used, setUsed] = useState<Set<string>>(new Set());
  const [round, setRound] = useState(0);
  const [lives, setLives] = useState<number>(gameConfig.versus.lives);
  const [score, setScore] = useState(0);
  const [current, setCurrent] = useState<[VersusCard, VersusCard] | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [endReason, setEndReason] = useState<"lives" | "cleared" | "time">("lives");
  const [flash, setFlash] = useState<"correct" | "wrong" | null>(null);
  const [highscores, setHighscores] = useState<Highscore[]>(readHighscores);
  const [swapEntry, setSwapEntry] = useState<HistoryEntry | null>(null);
  const [fixEntry, setFixEntry] = useState<HistoryEntry | null>(null);
  const [modalCard, setModalCard] = useState<string | null>(null);
  const [swapError, setSwapError] = useState("");
  const [swapSaving, setSwapSaving] = useState(false);
  const config = gameConfig.versus;
  const timedConfig = config.timed;
  const [remainingMs, setRemainingMs] = useState<number>(timedConfig.durationMs);
  const [locked, setLocked] = useState(false); // anti-mash lockout ("Slow down!")
  const endsAtRef = useRef(0);
  const shownAtRef = useRef(0); // when the current pair appeared, for reaction times
  const lockedRef = useRef(false);
  const lockTimerRef = useRef<number | undefined>(undefined);
  const mashWindowRef = useRef<MashSample[]>([]);
  const scoreRef = useRef(0);
  scoreRef.current = score;
  const timedRunning = mode === "timed" && started && !ended;
  const modeHighscores = highscores.filter((entry) => entry.mode === mode);

  useEffect(() => {
    if (!board) return;
    const queries = board.grid.flat().filter(Boolean);
    fetchJson<{ results?: Record<string, ImageResult | null> }>(
      "versus-images",
      `${API}/api/v1/images`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ queries }),
      },
    ).then((response) => setImages(response.results || {})).catch(() => setImages({}));
  }, [board]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!started || ended || swapEntry || fixEntry || modalCard) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.matches("input, textarea, select") || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if (key === "arrowleft" || key === "a") {
        event.preventDefault();
        submitGuess("left");
      } else if (key === "arrowup" || key === "arrowdown" || key === "w" || key === "s") {
        event.preventDefault();
        submitGuess("equal");
      } else if (key === "arrowright" || key === "d") {
        event.preventDefault();
        submitGuess("right");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!timedRunning) return;
    const id = window.setInterval(() => {
      const left = Math.max(0, endsAtRef.current - performance.now());
      setRemainingMs(left);
      if (left <= 0) {
        window.clearInterval(id);
        finishRun("time", scoreRef.current);
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [timedRunning, activeSeed]);

  useEffect(() => () => window.clearTimeout(lockTimerRef.current), []);

  function showPair(pair: [VersusCard, VersusCard] | null) {
    setCurrent(pair);
    shownAtRef.current = performance.now();
  }

  function clearLockout() {
    window.clearTimeout(lockTimerRef.current);
    lockedRef.current = false;
    setLocked(false);
    mashWindowRef.current = [];
  }

  function startLockout() {
    lockedRef.current = true;
    setLocked(true);
    mashWindowRef.current = []; // clean slate afterwards, so one lockout never chains into the next
    window.clearTimeout(lockTimerRef.current);
    lockTimerRef.current = window.setTimeout(() => {
      lockedRef.current = false;
      setLocked(false);
      shownAtRef.current = performance.now(); // reaction time counts from the moment input is allowed again
    }, timedConfig.lockoutMs);
  }

  // Space: once the run is over, start a new run (new seed, same mode).
  useSpaceKey(
    started && ended && !swapEntry && !fixEntry && !modalCard ? () => startRun(randomSeed(), mode) : null,
    { phase: "end", armDelayMs: 600 },
  );

  function nextPair(
    runSnapshot: VersusCard[],
    seed: string,
    nextRound: number,
    nextUsed: Set<string>,
  ) {
    if (!board) return null;
    return drawPair(
      runSnapshot,
      board.grid.length,
      seed,
      nextRound,
      nextUsed,
      config.equalPairChance,
      mode,
    );
  }

  function startRun(seedOverride?: string, modeOverride?: VersusMode) {
    if (!board) return;
    const runMode = modeOverride ?? mode;
    setMode(runMode);
    const seed = config.showSeed
      ? ((seedOverride ?? seedField) || randomSeed())
      : randomSeed();
    const runSnapshot = snapshotCards(board.grid);
    const runUsed = new Set<string>();
    const pair = drawPair(
      runSnapshot,
      board.grid.length,
      seed,
      0,
      runUsed,
      config.equalPairChance,
      runMode,
    );
    clearLockout();
    endsAtRef.current = performance.now() + timedConfig.durationMs;
    setRemainingMs(timedConfig.durationMs);
    setSeedField(seed);
    setActiveSeed(seed);
    setSnapshot(runSnapshot);
    setUsed(runUsed);
    setRound(pair ? 0 : 0);
    setLives(config.lives);
    setScore(0);
    setHistory([]);
    setEnded(false);
    setEndReason("lives");
    setStarted(true);
    if (!pair) {
      setCurrent(null);
      setEnded(true);
      setEndReason("cleared");
      recordHighscore(0);
    } else {
      showPair(pair);
    }
  }

  function recordHighscore(finalScore: number) {
    setHighscores((current) => {
      const nextRunName = `Run ${current.length + 1}`;
      const entry = {
        seed: config.showSeed ? activeSeed : nextRunName,
        score: finalScore,
        mode,
      };
      const entryKey = (item: Highscore) => `${item.mode}:${item.seed}`;
      const bySeed = new Map(current.map((item) => [entryKey(item), item]));
      const previous = bySeed.get(entryKey(entry));
      if (!previous || finalScore > previous.score) bySeed.set(entryKey(entry), entry);
      // Modes are not comparable, so each one keeps its own top list.
      const next = (["balanced", "shuffle", "timed"] as VersusMode[]).flatMap((scoreMode) => [...bySeed.values()]
        .filter((item) => item.mode === scoreMode)
        .sort((left, right) => right.score - left.score)
        .slice(0, config.highscoresKept));
      try { sessionStorage.setItem(HIGHSCORE_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }

  function finishRun(reason: "lives" | "cleared" | "time", finalScore: number) {
    clearLockout();
    setEnded(true);
    setEndReason(reason);
    setCurrent(null);
    recordHighscore(finalScore);
  }

  function submitGuess(guess: Guess) {
    if (!started || ended || !board || !current) return;
    const timed = mode === "timed";
    let reaction = 0;
    if (timed) {
      if (lockedRef.current) return;
      reaction = performance.now() - shownAtRef.current;
      if (isSubHuman(reaction, timedConfig)) return; // faster than a human can react: not a guess at all
    }
    const [left, right] = current;
    const leftLive = findCard(board.grid, left.name);
    const rightLive = findCard(board.grid, right.name);
    const outcome = leftLive && rightLive
      ? outcomeOf(leftLive, rightLive, board.grid.length)
      : "equal";
    const correct = isCorrect(guess, outcome);
    const livesAfter = timed ? lives : lives - (correct ? 0 : 1);
    const points = timed ? timedPoints(correct, outcome, timedConfig.equalPoints) : scoreFor(config.scoreMode, correct, livesAfter);
    const nextLives = Math.max(0, livesAfter);
    const nextScore = score + points;
    const nextHistory: HistoryEntry = {
      id: round + 1,
      left: left.name,
      right: right.name,
      guess,
      correct,
      actual: outcome,
    };

    setLives(nextLives);
    setScore(nextScore);
    setHistory((entries) => [nextHistory, ...entries]);
    setFlash(correct ? "correct" : "wrong");
    playGuessSound(correct);
    window.setTimeout(() => setFlash(null), 650);

    if (!timed && nextLives === 0) {
      finishRun("lives", nextScore);
      return;
    }
    if (timed) {
      const window = pushSample(mashWindowRef.current, sampleFor(reaction, correct, outcome === "equal"), timedConfig);
      if (shouldLockOut(window, timedConfig)) startLockout();
      else mashWindowRef.current = window;
    }

    const nextUsed = new Set(used);
    nextUsed.add(keyForCard(left));
    nextUsed.add(keyForCard(right));
    const nextRound = round + 1;
    const pair = nextPair(snapshot, activeSeed, nextRound, nextUsed);
    setUsed(nextUsed);
    setRound(nextRound);
    if (!pair) finishRun("cleared", nextScore);
    else showPair(pair);
  }

  function liveActual(entry: HistoryEntry): Outcome {
    if (!board) return entry.actual;
    const left = findCard(board.grid, entry.left);
    const right = findCard(board.grid, entry.right);
    return left && right ? outcomeOf(left, right, board.grid.length) : entry.actual;
  }

  function liveLocation(name: string) {
    return board ? findCard(board.grid, name) : null;
  }

  function historyEditType(entry: HistoryEntry): "swap" | "fix" | null {
    if (entry.correct) return null;
    if (!board) return null;
    const left = liveLocation(entry.left);
    const right = liveLocation(entry.right);
    if (!left || !right) return null;
    if (entry.guess === "equal") return "fix";
    const leftTier = tierOf(left.row, left.col, board.grid.length);
    const rightTier = tierOf(right.row, right.col, board.grid.length);
    return leftTier === rightTier ? "fix" : "swap";
  }

  async function confirmSwap(entry: HistoryEntry) {
    if (!board || swapSaving) return;
    setSwapError("");
    const left = findCard(board.grid, entry.left);
    const right = findCard(board.grid, entry.right);
    if (!left || !right) {
      setSwapError("Card no longer on board");
      return;
    }
    const next = applyMove(
      board,
      { type: "board", row: left.row, col: left.col },
      { type: "board", row: right.row, col: right.col },
    );
    setSwapSaving(true);
    try {
      await boardApi.saveLayout(next.grid, next.todos, board.revision);
      setHistory((entries) => entries.map((item) => item.id === entry.id
        ? { ...item, correct: true, edited: true }
        : item));
      setSwapEntry(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save the board";
      if (message.includes("409") || message.toLowerCase().includes("stale")) {
        setSwapError("Board changed elsewhere. Reload and try again.");
      } else {
        setSwapError(message);
      }
    } finally {
      setSwapSaving(false);
    }
  }

  function reEvaluateAfterFix(entry: HistoryEntry, draft: BoardState) {
    const left = findCard(draft.grid, entry.left);
    const right = findCard(draft.grid, entry.right);
    if (!left || !right) {
      setHistory((entries) => entries.map((item) => item.id === entry.id
        ? { ...item, edited: true }
        : item));
      return;
    }
    const outcome = outcomeOf(left, right, draft.grid.length);
    setHistory((entries) => entries.map((item) => item.id === entry.id
      ? { ...item, correct: isCorrect(item.guess, outcome), edited: true }
      : item));
  }

  const hearts = `${"♥".repeat(lives)}${"♡".repeat(Math.max(0, config.lives - lives))}`;

  return <section className="versus-page">
    <button type="button" className="back-button" onClick={onBack}>← All games</button>
    <div className="versus-heading">
      <div><p className="eyebrow">VERSUS</p><h1>Which card ranks <em>higher?</em></h1></div>
      {config.showSeed && <div className="maze-seed-bar">
        <label>SEED
          <input
            value={seedField}
            disabled={started && !ended}
            onChange={(event) => setSeedField(event.target.value.replace(/[^0-9]/g, "").slice(0, 12))}
          />
        </label>
        <button type="button" disabled={started && !ended} onClick={() => setSeedField(randomSeed())} aria-label="Generate new Versus seed">↻</button>
      </div>}
    </div>

    {!started ? <section className="versus-mode-select">
      <p className="intro">Guess the board tier. Higher means fewer points away from the top corner.</p>
      <div className="mode-grid">
        <button type="button" className="mode-card" disabled={!board} onClick={() => startRun(undefined, "balanced")}>
          <span>Balanced</span><h2>Mixed pairs</h2>
          <p>Some rounds pair cards from the same tier, and no card repeats within a run.</p>
        </button>
        <button type="button" className="mode-card" disabled={!board} onClick={() => startRun(undefined, "shuffle")}>
          <span>Shuffle</span><h2>Pure random</h2>
          <p>Any two cards, completely random. Cards can come back, so you can keep playing to sort the board.</p>
        </button>
        <button type="button" className="mode-card" disabled={!board} onClick={() => startRun(undefined, "timed")}>
          <span>Timed</span><h2>Beat the clock</h2>
          <p>{timedConfig.durationMs / 1000} seconds of random pairs. 1 point per correct guess, {timedConfig.equalPoints} for spotting an equal pair. Mashing the buttons locks you out.</p>
        </button>
      </div>
    </section> : <>
      <div className="versus-status">
        {mode === "timed"
          ? <span className={`versus-timer ${remainingMs <= timedConfig.lowTimeMs ? "low" : ""}`} aria-label="Time left">
              {formatTime(remainingMs)}
              <i style={{ width: `${Math.max(0, Math.min(100, (remainingMs / timedConfig.durationMs) * 100))}%` }} />
            </span>
          : <span className="versus-hearts" aria-label={`${lives} lives`}>{hearts}</span>}
        <strong>Score {score}</strong>
        <span>{modeLabel(mode)}</span>
        {config.showSeed && <span>Seed {activeSeed}</span>}
      </div>

      {!ended && current && <div className={`versus-play-area ${locked ? "locked" : ""}`}>
        {locked && <div className="versus-lockout" role="alert">
          <strong>Slow down!</strong>
          <span>Inputs are paused for a moment.</span>
          <i style={{ animationDuration: `${timedConfig.lockoutMs}ms` }} />
        </div>}
        {flash && <div className={`versus-result-pop ${flash}`} role="status" aria-live="polite">
          {flash === "correct" ? "Correct" : "Wrong"}
        </div>}
        <article className="versus-card clickable" role="button" tabIndex={0} aria-label={`Open image options for ${cardText(current[0].name).name}`} onClick={() => { if (!timedRunning) setModalCard(current[0].name); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); setModalCard(current[0].name); } }}>
          {(() => {
            const text = cardText(current[0].name);
            const source = assetUrl(images[current[0].name]?.thumbnail_url || images[current[0].name]?.image_url);
            return <>
              {source ? <RemoteImage source={source} alt={text.name} className="versus-card-image" /> : <div className="versus-card-image versus-card-loading">Loading</div>}
              <strong>{text.name}</strong>{text.context && <span>{text.context}</span>}
            </>;
          })()}
        </article>
        <div className={`versus-guess-buttons ${flash ? `flash-${flash}` : ""}`}>
          <button type="button" aria-label="Left card is higher" title="← or A" disabled={locked} onClick={() => submitGuess("left")}>&gt;</button>
          <button type="button" aria-label="Same tier" title="↑ ↓ or W S" disabled={locked} onClick={() => submitGuess("equal")}>=</button>
          <button type="button" aria-label="Right card is higher" title="→ or D" disabled={locked} onClick={() => submitGuess("right")}>&lt;</button>
        </div>
        <article className="versus-card clickable" role="button" tabIndex={0} aria-label={`Open image options for ${cardText(current[1].name).name}`} onClick={() => { if (!timedRunning) setModalCard(current[1].name); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); setModalCard(current[1].name); } }}>
          {(() => {
            const text = cardText(current[1].name);
            const source = assetUrl(images[current[1].name]?.thumbnail_url || images[current[1].name]?.image_url);
            return <>
              {source ? <RemoteImage source={source} alt={text.name} className="versus-card-image" /> : <div className="versus-card-image versus-card-loading">Loading</div>}
              <strong>{text.name}</strong>{text.context && <span>{text.context}</span>}
            </>;
          })()}
        </article>
      </div>}

      {ended && <div className="game-end-panel versus-end-panel">
        <p className="eyebrow">{endReason === "cleared" ? "BOARD CLEARED" : endReason === "time" ? "TIME'S UP" : "GAME OVER"}</p>
        <strong>{score}</strong><span>final score</span>
        {config.showSeed && <p>Seed {activeSeed}</p>}
        <div>
          <button type="button" onClick={() => startRun(randomSeed(), mode)}>Play again with a new seed <kbd className="key-hint">Space</kbd></button>
          {config.showSeed && <button type="button" onClick={() => startRun(activeSeed, mode)}>Replay this seed</button>}
          <button type="button" onClick={() => { setStarted(false); setEnded(false); setCurrent(null); setHistory([]); }}>Change mode</button>
          <button type="button" onClick={onBack}>← All games</button>
        </div>
      </div>}
    </>}

    {started && <div className="versus-results-layout">
      <section className="versus-history">
        <p className="eyebrow">ROUND HISTORY</p>
        {history.length === 0
          ? <p className="empty-result">No rounds yet.</p>
          : history.map((entry) => {
              const leftText = cardText(entry.left);
              const rightText = cardText(entry.right);
              const leftSource = assetUrl(images[entry.left]?.thumbnail_url || images[entry.left]?.image_url);
              const rightSource = assetUrl(images[entry.right]?.thumbnail_url || images[entry.right]?.image_url);
              const editType = timedRunning ? null : historyEditType(entry);
              const leftExists = Boolean(liveLocation(entry.left));
              const rightExists = Boolean(liveLocation(entry.right));
              return <article className={`versus-history-row ${entry.correct ? "correct" : "wrong"}`} key={entry.id}>
                <b>#{entry.id}</b>
                <div className="versus-history-card">
                  {leftSource ? <RemoteImage source={leftSource} alt={leftText.name} className="versus-history-image" /> : null}
                  <span>{leftText.name}</span>
                </div>
                <strong className="versus-history-compare" title="guessed : actual">
                  <b className={entry.correct ? "ok" : "bad"}>{symbolOf(entry.guess)}</b>
                  <i>:</i>
                  <b>{symbolOf(liveActual(entry))}</b>
                </strong>
                <div className="versus-history-card">
                  {rightSource ? <RemoteImage source={rightSource} alt={rightText.name} className="versus-history-image" /> : null}
                  <span>{rightText.name}</span>
                </div>
                <span className="versus-history-result" aria-label={entry.correct ? "Correct" : "Wrong"}>
                  {entry.correct ? "✓" : "✗"}{entry.edited && <em>fixed</em>}
                </span>
                {!entry.correct && !timedRunning && (!leftExists || !rightExists)
                  ? <small>Card no longer on board</small>
                  : !entry.correct && editType === "swap"
                    ? <button type="button" onClick={() => { setSwapEntry(entry); setSwapError(""); }}>Swap</button>
                    : !entry.correct && editType === "fix"
                      ? <button type="button" onClick={() => setFixEntry(entry)}>Fix</button>
                      : null}
              </article>;
            })}
      </section>
      <aside className="versus-highscores maze-highscores">
        <p className="eyebrow">SESSION HIGHSCORES · {modeLabel(mode).toUpperCase()}</p>
        {modeHighscores.length === 0
          ? <p className="empty-result">No scores yet.</p>
          : modeHighscores.map((highscore, index) => <div className="maze-highscore-row" key={`${highscore.mode}:${highscore.seed}`}>
              <span>#{index + 1}</span>
              <strong>{config.showSeed ? highscore.seed : `Run ${index + 1}`}</strong>
              <b>{highscore.score}</b>
            </div>)}
        <small>Scores are comparable only while the board is unchanged.</small>
      </aside>
    </div>}

    {modalCard && <ImageModal
      name={cardText(modalCard).name}
      context={cardText(modalCard).context}
      isTodo={false}
      onClose={() => setModalCard(null)}
      onDeleted={() => undefined}
      onChanged={(image) => setImages((current) => ({ ...current, [modalCard]: image }))}
      onEdited={async (name, context) => {
        const target = composeCardName(name.trim() || cardText(modalCard).name, context);
        if (!target || target === modalCard) return;
        try {
          await boardApi.renameCard(modalCard, target);
          // The run in progress keeps playing with the renamed card.
          const swap = (value: string) => (value === modalCard ? target : value);
          setSnapshot((cards) => cards.map((card) => ({ ...card, name: swap(card.name) })));
          setCurrent((pair) => (pair ? [{ ...pair[0], name: swap(pair[0].name) }, { ...pair[1], name: swap(pair[1].name) }] : pair));
          setHistory((entries) => entries.map((entry) => ({ ...entry, left: swap(entry.left), right: swap(entry.right) })));
          setImages((current) => ({ ...current, [target]: current[modalCard] ?? null }));
          setModalCard(target);
        } catch (error) {
          return error instanceof Error ? error.message : "Could not rename the card";
        }
      }}
    />}

    {swapEntry && board && (() => {
      const left = findCard(board.grid, swapEntry.left);
      const right = findCard(board.grid, swapEntry.right);
      if (!left || !right) return null;
      const leftBefore = tierOf(left.row, left.col, board.grid.length);
      const rightBefore = tierOf(right.row, right.col, board.grid.length);
      const leftAfter = tierOf(right.row, right.col, board.grid.length);
      const rightAfter = tierOf(left.row, left.col, board.grid.length);
      return <div className="versus-modal-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setSwapEntry(null);
      }}>
        <section className="versus-fix-modal" role="dialog" aria-modal="true" aria-label="Confirm card swap">
          <header className="versus-modal-header"><div><p className="eyebrow">SWAP</p><h2>Exchange these tiers</h2></div><button type="button" className="versus-modal-close" onClick={() => setSwapEntry(null)}>×</button></header>
          {swapError && <div className="versus-save-error" role="alert">
            <span>{swapError}</span>
            {swapError.startsWith("Board changed elsewhere") && <button type="button" onClick={async () => { await boardApi.reload(); setSwapError(""); }}>Reload</button>}
          </div>}
          <div className="versus-swap-preview">
            <div><strong>{swapEntry.left}</strong><span>{slotRef(left.row, left.col)} · Tier {leftBefore} · {pointsOf(left.row, left.col, board.grid.length)} pts</span><b>→ {slotRef(right.row, right.col)} · Tier {leftAfter} · {pointsOf(right.row, right.col, board.grid.length)} pts</b></div>
            <div><strong>{swapEntry.right}</strong><span>{slotRef(right.row, right.col)} · Tier {rightBefore} · {pointsOf(right.row, right.col, board.grid.length)} pts</span><b>→ {slotRef(left.row, left.col)} · Tier {rightAfter} · {pointsOf(left.row, left.col, board.grid.length)} pts</b></div>
          </div>
          <div className="versus-modal-actions">
            <button type="button" onClick={() => setSwapEntry(null)}>Cancel</button>
            <button type="button" className="confirm" disabled={swapSaving} onClick={() => void confirmSwap(swapEntry)}>{swapSaving ? "Saving..." : "Confirm swap"}</button>
          </div>
        </section>
      </div>;
    })()}

    {fixEntry && board && <VersusFixModal
      board={board}
      left={fixEntry.left}
      right={fixEntry.right}
      guess={fixEntry.guess}
      images={images}
      onClose={() => setFixEntry(null)}
      onSaved={(draft) => reEvaluateAfterFix(fixEntry, draft)}
      saveLayout={boardApi.saveLayout}
      reload={boardApi.reload}
    />}
  </section>;
}
