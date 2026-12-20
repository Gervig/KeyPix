import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { API, getBoard, type BoardData } from "./boardApi";
import { createFateGame, deleteFateGame, listFateGames, updateFateGame } from "./fateApi";
import {
  canPlayContextualized,
  drawPool,
  fittingContexts,
  evaluate,
  validateDraft,
  type FateCard,
  type FateGame,
  type FateMode,
  type FateSlot,
} from "./fateLogic";
import { RemoteImage, assetUrl, type ImageResult } from "./imageShared";
import { useSpaceKey } from "./useSpaceKey";

type View = "select" | "play" | "create";

const MAX_SLOTS = 5;

function randomSeed() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function describeSlots(slots: FateSlot[]) {
  return slots.map((slot) => `${slot.name} #${slot.rank}`).join(" · ");
}

export function Fate({ onBack }: { onBack: () => void }) {
  const [view, setView] = useState<View>("select");
  const [mode, setMode] = useState<FateMode>("random");
  const [board, setBoard] = useState<BoardData | null>(null);
  const [boardError, setBoardError] = useState("");
  const [games, setGames] = useState<FateGame[] | null>(null);
  const [gamesError, setGamesError] = useState("");
  const [game, setGame] = useState<FateGame | null>(null);
  const [seed, setSeed] = useState(randomSeed);
  const [forcedContext, setForcedContext] = useState<string | null>(null); // chosen in the context dropdown
  const [placed, setPlaced] = useState<(string | null)[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState("");
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});

  const loadGames = useCallback(async () => {
    try {
      setGames(await listFateGames());
      setGamesError("");
    } catch (error) {
      setGames([]);
      setGamesError(error instanceof Error ? error.message : "Could not load the games");
    }
  }, []);

  useEffect(() => {
    void loadGames();
    getBoard().then(setBoard).catch((error) => setBoardError(error instanceof Error ? error.message : "Could not load the board"));
  }, [loadGames]);

  const slotCount = game?.slots.length ?? 0;
  const pool = useMemo(
    () => (board && game ? drawPool(board.grid, slotCount, seed || "0", mode, mode === "contextualized" ? forcedContext : null) : null),
    [board, game, slotCount, seed, mode, forcedContext],
  );

  // Only the cards in play need images.
  const poolNames = pool ? pool.cards.map((card) => card.name) : [];
  const poolKey = poolNames.join("|");
  useEffect(() => {
    if (!poolNames.length) return;
    let cancelled = false;
    fetch(`${API}/api/v1/images`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries: poolNames }),
    })
      .then((response) => response.json())
      .then((body) => { if (!cancelled) setImages((current) => ({ ...current, ...(body.results || {}) })); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [poolKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const playable = useCallback((candidate: FateGame, forMode: FateMode) => {
    if (!board) return false;
    return forMode === "random" ? true : canPlayContextualized(board.grid, candidate.slots.length);
  }, [board]);

  function begin(next: FateGame, nextMode: FateMode, nextSeed = randomSeed(), context: string | null = null) {
    setGame(next);
    setForcedContext(context);
    setMode(nextMode);
    setSeed(nextSeed);
    setPlaced(next.slots.map(() => null));
    setPicked(null);
    setSubmitted(false);
    setNotice("");
    setView("play");
  }

  /** Random game from the saved list, with a new seed (and so a new card pool). */
  function startRandomGame(nextMode: FateMode, avoidId?: string) {
    const options = (games ?? []).filter((candidate) => playable(candidate, nextMode));
    if (!options.length) {
      setNotice(nextMode === "contextualized" && (games ?? []).length
        ? "No saved game fits a context group on the board (a context needs at least as many cards as the game has slots)."
        : "No games yet. Create one first.");
      setView("select");
      return;
    }
    const others = options.filter((candidate) => candidate.id !== avoidId);
    const choices = others.length ? others : options;
    begin(choices[Math.floor(Math.random() * choices.length)], nextMode);
  }

  function newGame() {
    startRandomGame(mode, game?.id);
  }

  function newSeed() {
    if (game) begin(game, mode, randomSeed(), mode === "contextualized" ? forcedContext : null);
  }

  function place(slotIndex: number, cardName: string) {
    if (submitted) return;
    setPlaced((current) => {
      const next = current.map((name) => (name === cardName ? null : name));
      next[slotIndex] = cardName;
      return next;
    });
    setPicked(null);
  }

  function clickSlot(slotIndex: number) {
    if (submitted) return;
    if (picked) place(slotIndex, picked);
    else if (placed[slotIndex]) setPlaced((current) => current.map((name, index) => (index === slotIndex ? null : name)));
  }

  function dropOnSlot(slotIndex: number, payload: string) {
    if (submitted || !payload.startsWith("card:")) return;
    const cardName = payload.slice(5);
    const from = placed.indexOf(cardName);
    const occupant = placed[slotIndex];
    setPlaced((current) => {
      const next = current.slice();
      if (from >= 0) next[from] = occupant ?? null; // dragging between slots swaps them
      next[slotIndex] = cardName;
      return next;
    });
    setPicked(null);
  }

  const contexts = board && game ? fittingContexts(board.grid, slotCount) : [];
  const activeContext = mode === "contextualized" ? (pool?.context ?? "") : "";

  const allPlaced = placed.length > 0 && placed.every(Boolean);
  const cardByName = new Map((pool?.cards ?? []).map((card) => [card.name, card]));
  const verdicts = game && pool && submitted && allPlaced
    ? evaluate(game.slots, placed.map((name) => cardByName.get(name as string) as FateCard))
    : null;
  const correctCount = verdicts ? verdicts.filter((verdict) => verdict.correct).length : 0;

  // Space is the keyboard shortcut for "New game" while playing.
  useSpaceKey(view === "play" ? newGame : null);

  const cardTile = (card: FateCard, extra: ReactNode = null, reveal = false) => {
    const source = assetUrl(images[card.name]?.thumbnail_url || images[card.name]?.image_url);
    return <>
      {source
        ? <RemoteImage source={source} alt={card.name} className="combo-card-image" />
        : <div className="combo-card-image combo-card-placeholder">No image</div>}
      <span>{card.name}</span>
      {reveal && <em className="fate-tier-badge">T{card.tier} · {card.points} pts</em>}
      {extra}
    </>;
  };

  const heading = (
    <div className="fate-heading">
      <div><p className="eyebrow">CHOOSE YOUR FATE</p>
        <h1>{view === "play" && game ? game.title : view === "create" ? <>Make your <em>game.</em></> : <>Choose your <em>fate.</em></>}</h1></div>
      {view === "play" && <div className="maze-seed-bar">
        <label>SEED<input value={seed} onChange={(event) => { setSeed(event.target.value.replace(/[^0-9]/g, "").slice(0, 12)); if (game) { setPlaced(game.slots.map(() => null)); setSubmitted(false); setPicked(null); } }} /></label>
        <button type="button" onClick={newSeed} aria-label="New card pool for this question" title="New card pool for this question">↻</button>
      </div>}
    </div>
  );

  return <section className="fate-page">
    <button type="button" className="back-button" onClick={() => (view === "select" ? onBack() : setView("select"))}>
      {view === "select" ? "← All games" : "← Modes"}
    </button>
    {heading}

    {boardError && <div className="market-error"><p className="eyebrow">BOARD ERROR</p><strong>{boardError}</strong></div>}
    {gamesError && <div className="market-error" role="alert"><p className="eyebrow">GAMES UNAVAILABLE</p><strong>{gamesError}</strong></div>}

    {view === "select" && <section className="versus-mode-select">
      <p className="intro">Party-game questions made by you: match every card to a slot, then see how the tiers would have ordered them.</p>
      {notice && <p className="fate-notice" role="status">{notice}</p>}
      <div className="mode-grid">
        <button type="button" className="mode-card" disabled={!board || !games} onClick={() => startRandomGame("random")}>
          <span>Random</span><h2>Any cards</h2>
          <p>A random game from your list with cards from across the whole board, spread over the tiers.</p>
        </button>
        <button type="button" className="mode-card" disabled={!board || !games} onClick={() => startRandomGame("contextualized")}>
          <span>Contextualized</span><h2>One context</h2>
          <p>All cards come from the same context group, picked at random from the groups that have enough cards.</p>
        </button>
        <button type="button" className="mode-card" onClick={() => { setNotice(""); setView("create"); }}>
          <span>Create</span><h2>Your games</h2>
          <p>Write a question like Kiss, Marry, Kill with 2 to 5 slots. {games ? `${games.length} saved.` : ""}</p>
        </button>
      </div>
    </section>}

    {view === "play" && game && <>
      {game.description && <p className="fate-description">{game.description}</p>}
      <div className="fate-toolbar">
        <div className="fate-mode-switch" role="group" aria-label="Mode">
          {(["random", "contextualized"] as FateMode[]).map((option) => (
            <button key={option} type="button" className={mode === option ? "active" : ""} aria-pressed={mode === option}
              onClick={() => option !== mode && startRandomGame(option)}>
              {option === "random" ? "Random" : "Contextualized"}
            </button>
          ))}
        </div>
        <label className="fate-select">
          <span>Game</span>
          <select value={game.id} aria-label="Choose a game" onChange={(event) => {
            const next = (games ?? []).find((candidate) => candidate.id === event.target.value);
            if (next) begin(next, mode);
          }}>
            {(games ?? []).map((candidate) => (
              <option key={candidate.id} value={candidate.id} disabled={!playable(candidate, mode)}>
                {candidate.title} ({candidate.slots.length})
              </option>
            ))}
          </select>
        </label>
        <label className="fate-select">
          <span>Context</span>
          <select value={activeContext.toLowerCase()} aria-label="Choose a context group" disabled={contexts.length === 0} onChange={(event) => {
            const chosen = contexts.find((option) => option.context.toLowerCase() === event.target.value);
            if (chosen) begin(game, "contextualized", randomSeed(), chosen.context);
          }}>
            {activeContext === "" && <option value="">{mode === "random" ? "Any (random mode)" : "Choose a context"}</option>}
            {contexts.map((option) => (
              <option key={option.context.toLowerCase()} value={option.context.toLowerCase()}>{option.context} ({option.size})</option>
            ))}
          </select>
        </label>
        <button type="button" className="fate-new-game" onClick={newGame}>New game <kbd className="key-hint">Space</kbd></button>
      </div>

      {!pool && board && <div className="market-error"><p className="eyebrow">NOT ENOUGH CARDS</p>
        <strong>The board cannot supply {slotCount} cards for this game. Press New game to try another.</strong></div>}

      {pool && <div className="fate-board">
        <div className="fate-cards">
          {submitted && verdicts && <div className="game-end-panel fate-result">
            <div><p className="eyebrow">RESULT</p><strong>{correctCount}/{slotCount}</strong><span>slots in the right place</span></div>
            <p>{correctCount === slotCount
              ? "The tiers agree with you on every slot."
              : "Underneath: the same slots filled the way the tiers would order them. The best card goes to slot #1."}</p>
          </div>}
        <div className="fate-row-label">Your choices</div>
        <div className="fate-slots" style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 190px))` }}>
          {game.slots.map((slot, index) => {
            const card = placed[index] ? cardByName.get(placed[index] as string) : undefined;
            const verdict = verdicts?.[index];
            return <div
              key={index}
              className={`fate-slot ${card ? "filled" : ""} ${picked && !submitted ? "targetable" : ""} ${verdict ? (verdict.correct ? "right" : "wrong") : ""}`}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => { event.preventDefault(); dropOnSlot(index, event.dataTransfer.getData("text/plain")); }}
            >
              <header><strong>{slot.name}</strong>{submitted && <b className="fate-rank">#{slot.rank}</b>}</header>
              <button type="button" className="fate-slot-body" onClick={() => clickSlot(index)} disabled={submitted}
                aria-label={card ? `${slot.name}: ${card.name}. Click to remove.` : `${slot.name}: empty`}>
                {card
                  ? <span className="combo-card fate-card" draggable={!submitted}
                      onDragStart={(event) => event.dataTransfer.setData("text/plain", `card:${card.name}`)}>
                      {cardTile(card, verdict ? <b className="fate-mark">{verdict.correct ? "✓" : "✗"}</b> : null, submitted)}
                    </span>
                  : <span className="fate-slot-empty">{picked ? "Place here" : "Choose a card"}</span>}
              </button>
            </div>;
          })}
        </div>


          {!submitted && <>
          <div className="fate-row-label">Cards <span>{placed.filter(Boolean).length}/{slotCount} placed</span></div>
          <div className="fate-pool" style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 190px))` }}>
            {pool.cards.map((card) => {
              const used = placed.includes(card.name);
              return used
                ? <div className="fate-pool-gap" key={card.name} aria-hidden="true" />
                : <button
                    type="button"
                    key={card.name}
                    className={`combo-card fate-card ${picked === card.name ? "selected" : ""}`}
                    draggable
                    onDragStart={(event) => event.dataTransfer.setData("text/plain", `card:${card.name}`)}
                    onClick={() => setPicked((current) => (current === card.name ? null : card.name))}
                    title={card.name}
                  >
                    {cardTile(card, picked === card.name ? <b>✓</b> : null)}
                  </button>;
            })}
          </div>
          </>}

          {submitted && verdicts && <>
          <div className="fate-row-label">Ideal order by tier</div>
          <div className="fate-slots ideal" style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 190px))` }}>
            {game.slots.map((slot, index) => {
              const verdict = verdicts[index];
              return <div key={index} className={`fate-slot filled ${verdict.correct ? "right" : "wrong"}`}>
                <header><strong>{slot.name}</strong><b className="fate-rank">#{slot.rank}</b></header>
                <div className="fate-slot-body">
                  <span className="combo-card fate-card">{cardTile(verdict.ideal, null, true)}</span>
                </div>
              </div>;
            })}
          </div>
          </>}
        </div>
        <aside className="fate-side">
          {!submitted ? <>
            <button type="button" className="market-purchase" disabled={!allPlaced} onClick={() => setSubmitted(true)}>Lock in my fate</button>
            <span className="fate-count-note">{placed.filter(Boolean).length}/{slotCount} placed</span>
            <span className="fate-hint">Pick a card, then a slot, or drag it across.</span>
          </> : <>
            <button type="button" className="market-purchase" onClick={newGame}>New game <kbd className="key-hint">Space</kbd></button>
            <button type="button" className="fate-side-secondary" onClick={newSeed}>New cards, same question</button>
          </>}
        </aside>
      </div>}
    </>}

    {view === "create" && <CreatePanel games={games ?? []} onSaved={loadGames} onPlay={(next) => begin(next, "random")} />}
  </section>;
}

function emptySlots(): FateSlot[] {
  return Array.from({ length: MAX_SLOTS }, (_, index) => ({ name: "", rank: index + 1 }));
}

function CreatePanel({ games, onSaved, onPlay }: { games: FateGame[]; onSaved: () => Promise<void>; onPlay: (game: FateGame) => void }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [count, setCount] = useState(3);
  const [slots, setSlots] = useState<FateSlot[]>(emptySlots);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const visible = slots.slice(0, count);
  const problems = validateDraft(title, visible);

  function reset() {
    setEditingId(null);
    setTitle("");
    setDescription("");
    setCount(3);
    setSlots(emptySlots());
    setError("");
  }

  function edit(game: FateGame) {
    setEditingId(game.id);
    setTitle(game.title);
    setDescription(game.description);
    setCount(game.slots.length);
    setSlots([...game.slots, ...emptySlots().slice(game.slots.length)]);
    setMessage("");
    setError("");
  }

  function setSlot(index: number, patch: Partial<FateSlot>) {
    setSlots((current) => current.map((slot, at) => (at === index ? { ...slot, ...patch } : slot)));
  }

  async function save() {
    if (problems.length || saving) return;
    setSaving(true);
    setError("");
    const draft = { title: title.trim(), description: description.trim(), slots: visible.map((slot) => ({ name: slot.name.trim(), rank: slot.rank })) };
    try {
      if (editingId) await updateFateGame(editingId, draft);
      else await createFateGame(draft);
      await onSaved();
      setMessage(editingId ? "Game updated." : "Game saved.");
      reset();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the game");
    } finally {
      setSaving(false);
    }
  }

  async function remove(game: FateGame) {
    if (!window.confirm(`Delete "${game.title}"?`)) return;
    try {
      await deleteFateGame(game.id);
      if (editingId === game.id) reset();
      await onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not delete the game");
    }
  }

  return <div className="fate-create">
    <form className="fate-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <p className="eyebrow">{editingId ? "EDIT GAME" : "NEW GAME"}</p>
      <label>Title<input value={title} maxLength={80} placeholder="Kiss, Marry, Kill" onChange={(event) => setTitle(event.target.value)} /></label>
      <label>Description <small>(optional, explains the game)</small>
        <textarea value={description} maxLength={600} rows={2} placeholder="Match each card to one slot." onChange={(event) => setDescription(event.target.value)} />
      </label>
      <div className="fate-count" role="group" aria-label="Number of slots">
        <span>Slots</span>
        {[2, 3, 4, 5].map((option) => (
          <button key={option} type="button" className={count === option ? "active" : ""} aria-pressed={count === option} onClick={() => setCount(option)}>{option}</button>
        ))}
      </div>
      <div className="fate-slot-editor">
        <div className="fate-slot-editor-head"><span>Slot name</span><span title="1 = the slot that should get the best card. Slots can share a number.">Rank #</span></div>
        {visible.map((slot, index) => (
          <div className="fate-slot-editor-row" key={index}>
            <input value={slot.name} maxLength={40} placeholder={["Kiss", "Marry", "Kill", "Slot 4", "Slot 5"][index]} aria-label={`Slot ${index + 1} name`} onChange={(event) => setSlot(index, { name: event.target.value })} />
            <select value={slot.rank} aria-label={`Slot ${index + 1} rank`} onChange={(event) => setSlot(index, { rank: Number(event.target.value) })}>
              {[1, 2, 3, 4, 5].map((rank) => <option key={rank} value={rank}>#{rank}</option>)}
            </select>
          </div>
        ))}
        <p className="fate-hint">#1 is the slot that should get the best card, higher numbers get worse cards. Slots can share a number.</p>
      </div>
      {error && <p className="fate-error" role="alert">{error}</p>}
      {message && <p className="fate-notice" role="status">{message}</p>}
      <div className="fate-form-actions">
        <button type="submit" className="market-purchase" disabled={problems.length > 0 || saving}>{saving ? "Saving..." : editingId ? "Save changes" : "Save game"}</button>
        {editingId && <button type="button" onClick={reset}>Cancel edit</button>}
        {problems.length > 0 && (title || visible.some((slot) => slot.name)) && <span className="fate-hint">{problems[0]}</span>}
      </div>
    </form>

    <aside className="fate-saved">
      <p className="eyebrow">SAVED GAMES · {games.length}</p>
      {games.length === 0 && <p className="empty-result">No games yet.</p>}
      {games.map((game) => (
        <div className="fate-saved-row" key={game.id}>
          <div><strong>{game.title}</strong><span>{describeSlots(game.slots)}</span></div>
          <div className="fate-saved-actions">
            <button type="button" onClick={() => onPlay(game)}>Play</button>
            <button type="button" onClick={() => edit(game)}>Edit</button>
            <button type="button" onClick={() => void remove(game)}>Delete</button>
          </div>
        </div>
      ))}
    </aside>
  </div>;
}
