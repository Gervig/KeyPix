import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { installAudioUnlock, isMuted, play, preloadSounds, setMuted, subscribeMuted } from "./booster/boosterAudio";
import { wrapRel } from "./booster/boosterCarousel";
import { BoosterPackCarousel, type CarouselPack } from "./booster/BoosterPackCarousel";
import { boosterConfig, buildBoosterCardData, buildTodoCardData, tierLabel, type BoosterCardData } from "./booster/boosterConfig";
import { BoosterStageCanvas } from "./booster/BoosterStageCanvas";
import { boosterFlowReducer, firstHidden, initialFlowState, isHidden, spaceAction } from "./booster/boosterFlow";
import { mysteryIndices } from "./booster/boosterMystery";
import {
  buildPackDefs,
  describePack,
  drawCards,
  packSkinRequest,
  stepIndex,
  type BoosterPackDef,
} from "./booster/boosterPacks";
import { boosterPacksConfig } from "./booster/boosterPacksConfig";
import { assetUrl, type ImageResult } from "./imageShared";
import { useSpaceKey } from "./useSpaceKey";

type BoardData = { grid: string[][]; todos: string[]; revision: number };
const API = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

/** Where the pack that was opened last is remembered (also for the next visit) */
const LAST_PACK_KEY = "keypix.booster.lastPack";
/** How long a pack waits for the pictures of its cards before it is opened without them */
const IMAGE_WAIT_MS = 2500;

type Screen = "select" | "play";
/** The pack selection stays on screen, faded out, until the opened pack has taken its place */
type Handover = "none" | "waiting" | "fading";

function loadLastPackId(): string | null {
  if (!boosterPacksConfig.rememberLastPack) return null;
  try {
    return window.localStorage.getItem(LAST_PACK_KEY);
  } catch {
    return null;
  }
}

function saveLastPackId(id: string): void {
  if (!boosterPacksConfig.rememberLastPack) return;
  try {
    window.localStorage.setItem(LAST_PACK_KEY, id);
  } catch {
    // storage can be blocked: the selection then simply starts at the first pack
  }
}

const withTimeout = (promise: Promise<unknown>, ms: number): Promise<unknown> =>
  Promise.race([promise, new Promise<void>((resolve) => window.setTimeout(resolve, ms))]);

type PendingPick = { def: BoosterPackDef; cards: BoosterCardData[] | null; animationDone: boolean };

export function BoosterSimulator({ onBack }: { onBack: () => void }) {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [loading, setLoading] = useState(true);
  const imagesRef = useRef<Record<string, ImageResult | null>>({});
  const inflight = useRef<Map<string, Promise<void>>>(new Map());

  // Which part of the simulator is showing, and which pack it is about
  const [screen, setScreen] = useState<Screen>("select");
  const [focusId, setFocusId] = useState<string | null>(loadLastPackId);
  const [selecting, setSelecting] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [handover, setHandover] = useState<Handover>("none");
  const [carouselKey, setCarouselKey] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [packReady, setPackReady] = useState(false);
  const pendingPick = useRef<PendingPick | null>(null);
  const autoRip = useRef(false);
  /** Changes whenever a pack is picked or left, so a slow picture lookup of an earlier pack is ignored */
  const session = useRef(0);

  // The pack that is being opened
  const [packId, setPackId] = useState(0);
  const [drawn, setDrawn] = useState<BoosterCardData[]>([]);
  const [flow, dispatch] = useReducer(boosterFlowReducer, initialFlowState);
  const { phase, cursor, revealed, revealing, revealToken, focusedIndex } = flow;
  const revealBusy = revealing !== null;
  const [packsOpened, setPacksOpened] = useState(0);
  const [usingCustomPack, setUsingCustomPack] = useState<boolean | null>(null);
  const muted = useSyncExternalStore(subscribeMuted, isMuted, () => false);

  useEffect(() => {
    preloadSounds();
    return installAudioUnlock();
  }, []);

  // Interface sounds (the animation's own sounds are played by the stage).
  const lastCursor = useRef(cursor);
  const lastPhaseRef = useRef(phase);
  const lastFocus = useRef(focusedIndex);
  const lastPackId = useRef(packId);
  useEffect(() => {
    if (phase === "browsing" && lastPhaseRef.current === "browsing" && cursor !== lastCursor.current) {
      play(cursor > lastCursor.current ? "card_next" : "card_prev");
    }
    if (phase === "revealed" && lastPhaseRef.current !== "revealed") play("lineup_fan");
    if (focusedIndex !== lastFocus.current && phase === "revealed") {
      play(focusedIndex !== null ? "card_inspect" : "card_release");
    }
    if (packId !== lastPackId.current) play("pack_appear");
    lastCursor.current = cursor;
    lastPhaseRef.current = phase;
    lastFocus.current = focusedIndex;
    lastPackId.current = packId;
  }, [phase, cursor, focusedIndex, packId]);

  // ---- pictures of the cards --------------------------------------------------------------------------------------

  /**
   * Looks up the pictures of cards. Every card is only asked for once, and the answer is kept in `imagesRef` (as well as
   * in state) so a pack that is being drawn can read it straight away. Resolves when the pictures have arrived or failed.
   */
  const lookupImages = useCallback((names: string[]): Promise<void> => {
    const wanted = [...new Set(names.filter(Boolean))];
    const fresh = wanted.filter((name) => !(name in imagesRef.current) && !inflight.current.has(name));
    if (fresh.length > 0) {
      const batch = fetch(`${API}/api/v1/images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ queries: fresh }),
      })
        .then((res) => (res.ok ? (res.json() as Promise<{ results?: Record<string, ImageResult | null> }>) : { results: {} }))
        .then((payload) => {
          imagesRef.current = { ...imagesRef.current, ...(payload.results || {}) };
          setImages(imagesRef.current);
        })
        .catch(() => undefined)
        .finally(() => fresh.forEach((name) => inflight.current.delete(name)));
      fresh.forEach((name) => inflight.current.set(name, batch));
    }
    const waiting = wanted.map((name) => inflight.current.get(name)).filter((p): p is Promise<void> => Boolean(p));
    return Promise.all(waiting).then(() => undefined);
  }, []);

  useEffect(() => {
    let active = true;
    fetch(`${API}/api/v1/board`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load board");
        return res.json() as Promise<BoardData>;
      })
      .then((data) => {
        if (!active) return;
        setBoard(data);
        setLoading(false);
        // Only the board cards are looked up right away; a TODO card gets its picture when it is drawn into a pack.
        return lookupImages(data.grid.flat().filter(Boolean));
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [lookupImages]);

  const imageUrlOf = useCallback((fullName: string): string | null => {
    const found = imagesRef.current[fullName];
    return assetUrl(found?.image_url || found?.thumbnail_url) || null;
  }, []);

  // The board cards and the TODO cards (not on the board, so worth 0 points)
  const allCards = useMemo<BoosterCardData[]>(() => {
    if (!board) return [];
    const size = board.grid.length;
    const url = (fullName: string) => {
      const found = images[fullName];
      return assetUrl(found?.image_url || found?.thumbnail_url) || null;
    };
    const list: BoosterCardData[] = [];
    board.grid.forEach((row, rIdx) => {
      row.forEach((fullName, cIdx) => {
        if (!fullName) return;
        list.push(buildBoosterCardData(fullName, rIdx, cIdx, size, url(fullName)));
      });
    });
    board.todos.forEach((fullName, index) => {
      if (!fullName) return;
      list.push(buildTodoCardData(fullName, index, size, url(fullName)));
    });
    return list;
  }, [board, images]);

  const cardById = useMemo(() => {
    const map = new Map<string, BoosterCardData>();
    allCards.forEach((card) => map.set(card.id, card));
    return map;
  }, [allCards]);
  const cardByIdRef = useRef(cardById);
  cardByIdRef.current = cardById;

  const packDefs = useMemo<BoosterPackDef[]>(() => buildPackDefs(allCards), [allCards]);
  /** With one pack there is nothing to choose from (and no menu to go back to) */
  const choosing = packDefs.length > 1;
  const nextGoesToMenu = choosing && boosterPacksConfig.afterOpening === "menu";
  const artUrlOf = useCallback(
    (def: BoosterPackDef): string | null => (def.artCardId ? cardById.get(def.artCardId)?.imageUrl ?? null : null),
    [cardById],
  );

  const carouselPacks = useMemo<CarouselPack[]>(
    () => packDefs.map((def) => ({ id: def.id, skin: packSkinRequest(def, artUrlOf(def)) })),
    [packDefs, artUrlOf],
  );

  const focusIndex = useMemo(() => {
    const i = packDefs.findIndex((d) => d.id === focusId);
    return i >= 0 ? i : 0;
  }, [packDefs, focusId]);
  const focusDef = packDefs[focusIndex] ?? null;
  const activeDef = useMemo(() => packDefs.find((d) => d.id === activeId) ?? null, [packDefs, activeId]);
  const activeSkin = useMemo(() => (activeDef ? packSkinRequest(activeDef, artUrlOf(activeDef)) : null), [activeDef, artUrlOf]);

  // A card of the opened pack whose picture arrives late gets it, without disturbing the cards that are fine.
  useEffect(() => {
    setDrawn((current) => {
      let changed = false;
      const next = current.map((card) => {
        const fresh = cardById.get(card.id);
        if (fresh && fresh.imageUrl !== card.imageUrl) {
          changed = true;
          return fresh;
        }
        return card;
      });
      return changed ? next : current;
    });
  }, [cardById]);

  const packCards = drawn;
  const count = packCards.length;

  // ---- drawing a pack ---------------------------------------------------------------------------------------------

  /**
   * Draws the cards of a pack. When some of them have no picture yet (TODO cards are looked up when they are drawn),
   * `pending` resolves with the same cards once the pictures are there, or after a short wait.
   */
  const prepareCards = useCallback(
    (def: BoosterPackDef): { cards: BoosterCardData[]; pending: Promise<BoosterCardData[]> | null } => {
      const pool = def.poolIds.map((id) => cardByIdRef.current.get(id)).filter((c): c is BoosterCardData => Boolean(c));
      const withArt = (card: BoosterCardData): BoosterCardData => {
        if (card.imageUrl) return card;
        const url = imageUrlOf(card.fullName);
        return url ? { ...card, imageUrl: url } : card;
      };
      const cards = drawCards(def, pool).map(withArt);
      const names = cards.filter((c) => !c.imageUrl).map((c) => c.fullName);
      const unanswered = names.filter((n) => !(n in imagesRef.current));
      if (unanswered.length === 0) return { cards, pending: null };
      const pending = withTimeout(lookupImages(names), IMAGE_WAIT_MS).then(() => cards.map(withArt));
      return { cards, pending };
    },
    [imageUrlOf, lookupImages],
  );

  const screenRef = useRef(screen);
  screenRef.current = screen;

  /** The selection is over: show the pack, sealed. */
  const enterPlay = useCallback((def: BoosterPackDef, cards: BoosterCardData[]) => {
    const fromSelection = screenRef.current === "select";
    session.current += 1;
    dispatch({ type: "reset" });
    setDrawn(cards);
    setPackId((id) => id + 1);
    setActiveId(def.id);
    setFocusId(def.id);
    setSelecting(false);
    setPreparing(false);
    setPackReady(false);
    setHandover(fromSelection ? "waiting" : "none");
    setScreen("play");
    autoRip.current = boosterPacksConfig.ripOnSelect;
  }, []);

  const commitPick = useCallback(() => {
    const pick = pendingPick.current;
    if (!pick || !pick.cards || !pick.animationDone) return;
    pendingPick.current = null;
    enterPlay(pick.def, pick.cards);
  }, [enterPlay]);

  const pickPack = useCallback(() => {
    if (screen !== "select" || selecting || !focusDef) return;
    saveLastPackId(focusDef.id);
    setFocusId(focusDef.id);
    const { cards, pending } = prepareCards(focusDef);
    const pick: PendingPick = { def: focusDef, cards: pending ? null : cards, animationDone: false };
    pendingPick.current = pick;
    setSelecting(true);
    if (pending) {
      setPreparing(true);
      pending.then((ready) => {
        if (pendingPick.current !== pick) return;
        pick.cards = ready;
        setPreparing(false);
        commitPick();
      });
    }
  }, [screen, selecting, focusDef, prepareCards, commitPick]);

  const handleSelectDone = useCallback(() => {
    if (pendingPick.current) pendingPick.current.animationDone = true;
    commitPick();
  }, [commitPick]);

  // Only one pack to choose from: there is nothing to select, so it opens straight away.
  const soloStarted = useRef(false);
  useEffect(() => {
    if (packDefs.length !== 1 || screen !== "select" || soloStarted.current) return;
    soloStarted.current = true;
    const def = packDefs[0];
    const { cards, pending } = prepareCards(def);
    if (!pending) {
      enterPlay(def, cards);
      return;
    }
    setPreparing(true);
    pending.then((ready) => enterPlay(def, ready));
  }, [packDefs, screen, prepareCards, enterPlay]);

  const backToSelection = useCallback(() => {
    session.current += 1;
    pendingPick.current = null;
    dispatch({ type: "reset" });
    if (activeId) setFocusId(activeId);
    setSelecting(false);
    setPreparing(false);
    setHandover("none");
    setCarouselKey((k) => k + 1);
    setScreen("select");
  }, [activeId]);

  // Backspace: back to All packs, standing on the pack that is open
  useEffect(() => {
    if (screen !== "play" || !choosing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Backspace" || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.matches("input, textarea, select") || target.isContentEditable)) return;
      event.preventDefault();
      backToSelection();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [screen, choosing, backToSelection]);

  // ---- the selection ----------------------------------------------------------------------------------------------

  const turn = useCallback(
    (delta: number) => {
      if (packDefs.length < 2 || selecting) return;
      const next = stepIndex(focusIndex, delta, packDefs.length);
      setFocusId(packDefs[next].id);
      play(delta > 0 ? "card_next" : "card_prev");
    },
    [packDefs, focusIndex, selecting],
  );

  const handleCarouselIndex = useCallback(
    (index: number) => {
      const def = packDefs[index];
      if (!def || def.id === packDefs[focusIndex]?.id) return;
      play(wrapRel(index - focusIndex, packDefs.length) > 0 ? "card_next" : "card_prev");
      setFocusId(def.id);
    },
    [packDefs, focusIndex],
  );

  useEffect(() => {
    if (screen !== "select" || packDefs.length < 2 || selecting) return;
    let lastStep = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.matches("input, textarea, select") || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      const delta = key === "arrowright" || key === "d" ? 1 : key === "arrowleft" || key === "a" ? -1 : 0;
      if (delta !== 0) {
        event.preventDefault();
        const now = performance.now();
        if (now - lastStep < 110) return; // holding the key turns the ring steadily instead of whirling it
        lastStep = now;
        turn(delta);
      } else if (key === "enter" && !event.repeat && !(target && target.closest("button, a"))) {
        event.preventDefault();
        pickPack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [screen, packDefs.length, selecting, turn, pickPack]);

  // ---- the stage takes over from the selection --------------------------------------------------------------------

  const handlePackReady = useCallback((isCustom: boolean) => {
    setUsingCustomPack(isCustom);
    setPackReady(true);
    setHandover((h) => (h === "waiting" ? "fading" : h));
  }, []);

  useEffect(() => {
    if (handover === "none") return;
    // The selection fades out once the pack is ready (or anyway, after a moment, in case it never reports)
    const timer = window.setTimeout(() => setHandover(handover === "waiting" ? "fading" : "none"), handover === "waiting" ? 2500 : 420);
    return () => window.clearTimeout(timer);
  }, [handover]);

  const triggerOpenPack = useCallback(() => {
    if (screen !== "play" || phase !== "sealed" || count === 0) return;
    dispatch({ type: "open", count, mystery: mysteryIndices(packCards, boosterConfig.reveal.maxTier) });
    setPacksOpened((c) => c + 1);
  }, [screen, phase, count, packCards]);

  // Opening right after the pack was picked (`ripOnSelect`)
  useEffect(() => {
    if (!packReady || !autoRip.current || phase !== "sealed" || screen !== "play") return;
    autoRip.current = false;
    triggerOpenPack();
  }, [packReady, phase, screen, triggerOpenPack]);

  const skipToLineup = useCallback(() => dispatch({ type: "skip" }), []);
  const stepNext = useCallback(() => dispatch({ type: "next", count }), [count]);
  const stepPrev = useCallback(() => dispatch({ type: "prev" }), []);
  const requestReveal = useCallback((index: number) => dispatch({ type: "requestReveal", index }), []);
  const selectCard = useCallback((index: number | null) => dispatch({ type: "focus", index, count }), [count]);
  const handleEmerged = useCallback(() => dispatch({ type: "emerged" }), []);
  const handleRevealed = useCallback(() => dispatch({ type: "revealComplete" }), []);

  /** Another pack of the same kind: a new draw from the same cards. */
  const spawnNextPack = useCallback(() => {
    if (!activeDef || preparing) return;
    const { cards, pending } = prepareCards(activeDef);
    const show = (ready: BoosterCardData[]) => {
      dispatch({ type: "reset" });
      setDrawn(ready);
      setPackId((id) => id + 1);
      setPackReady(false);
    };
    if (!pending) {
      show(cards);
      return;
    }
    const mine = session.current;
    setPreparing(true);
    pending.then((ready) => {
      if (mine !== session.current) return; // the player has left this pack in the meantime
      setPreparing(false);
      show(ready);
    });
  }, [activeDef, preparing, prepareCards]);

  const onSpace = useCallback(() => {
    if (screen === "select") {
      pickPack();
      return;
    }
    switch (spaceAction(flow)) {
      case "open":
        triggerOpenPack();
        break;
      case "skip":
        skipToLineup();
        break;
      case "reveal": {
        const index = firstHidden(flow);
        if (index !== null) requestReveal(index);
        break;
      }
      case "next":
        if (nextGoesToMenu) backToSelection();
        else spawnNextPack();
        break;
      default:
        break;
    }
  }, [screen, flow, nextGoesToMenu, pickPack, triggerOpenPack, skipToLineup, requestReveal, spawnNextPack, backToSelection]);

  // The mash guard keeps a quick second tap from skipping straight past what was just shown.
  const spaceEnabled = screen === "select" ? packDefs.length > 1 && !selecting : count > 0;
  useSpaceKey(spaceEnabled ? onSpace : null, {
    phase: screen === "select" ? "select" : `${phase}:${revealed.length}`,
    armDelayMs:
      screen === "select"
        ? 350
        : phase === "revealed"
        ? 400
        : phase === "ripping"
        ? 700
        : phase === "browsing"
        ? 250
        : handover !== "none"
        ? 450
        : 0,
  });

  // Browsing the stack: A / D or the left / right arrow keys.
  useEffect(() => {
    if (screen !== "play" || phase !== "browsing") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.matches("input, textarea, select") || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if (key === "arrowright" || key === "d") {
        event.preventDefault();
        stepNext();
      } else if (key === "arrowleft" || key === "a") {
        event.preventDefault();
        stepPrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [screen, phase, stepNext, stepPrev]);

  // Special (rare) cards stay a secret, including their points, until each has been turned over.
  const hiddenAt = (i: number) => isHidden(flow, i);
  const hiddenCount = flow.mystery.filter((i) => !revealed.includes(i)).length;
  const totalPackPoints = packCards.reduce((sum, c, i) => (hiddenAt(i) ? sum : sum + c.points), 0);
  const focusedCard = focusedIndex !== null ? packCards[focusedIndex] ?? null : null;
  const showFocusBanner = focusedCard !== null && focusedIndex !== null && !hiddenAt(focusedIndex);
  const atHiddenCard = phase === "browsing" && hiddenAt(cursor);
  const atRevealedSpecial = phase === "browsing" && flow.mystery.includes(cursor) && !hiddenAt(cursor);

  const playing = screen === "play" && activeSkin !== null && count > 0;
  const showCarousel = choosing && (screen === "select" || handover !== "none");
  const info = focusDef ? describePack(focusDef) : null;

  return (
    <section className="booster-page">
      <button type="button" className="back-button" onClick={onBack}>
        ← All games
      </button>
      <div className="booster-heading">
        <div>
          <p className="eyebrow">KEYPIX ARCADE · 3D PACK OPENING</p>
          <h1>
            Booster pack <em>simulator.</em>
          </h1>
        </div>
        <div className="booster-meta">
          <span>
            Pack mesh:{" "}
            <code>
              {usingCustomPack === null
                ? boosterConfig.packModelUrl
                : usingCustomPack
                ? boosterConfig.packModelUrl
                : "Procedural foil fallback"}
            </code>
          </span>
          <span>
            Packs opened: <strong>{packsOpened}</strong>
          </span>
        </div>
      </div>

      {choosing || playing ? (
        <div className="booster-sim-layout">
          <div className="booster-stage-shell">
            {playing && activeSkin && (
              <BoosterStageCanvas
                packId={packId}
                cards={packCards}
                packSkin={activeSkin}
                phase={phase}
                browseIndex={cursor}
                focusedIndex={focusedIndex}
                revealed={revealed}
                revealingIndex={revealing}
                revealToken={revealToken}
                onOpenRequest={triggerOpenPack}
                onEmergeComplete={handleEmerged}
                onSelectCard={selectCard}
                onRequestReveal={requestReveal}
                onBrowseAdvance={stepNext}
                onRevealed={handleRevealed}
                onPackModelStatus={handlePackReady}
              />
            )}

            {showCarousel && (
              <div className={`booster-carousel-layer${screen === "play" ? " passive" : ""}${handover === "fading" ? " fading" : ""}`}>
                <BoosterPackCarousel
                  key={carouselKey}
                  packs={carouselPacks}
                  index={focusIndex}
                  selecting={selecting}
                  onIndexChange={handleCarouselIndex}
                  onSelect={pickPack}
                  onSelectDone={handleSelectDone}
                />
              </div>
            )}

            {screen === "select" && choosing && focusDef && info && (
              <>
                <div className={`booster-select-info${selecting ? " leaving" : ""}`} aria-live="polite">
                  <p className="eyebrow">{info.kind}</p>
                  <h2>{focusDef.name}</h2>
                  <p className="booster-select-detail">
                    {info.detail} · {focusDef.cardCount} cards per pack
                  </p>
                </div>
                <button
                  type="button"
                  className="booster-nav-btn left"
                  aria-label="Previous pack"
                  disabled={selecting}
                  onClick={() => turn(-1)}
                >
                  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                    <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="booster-nav-btn right"
                  aria-label="Next pack"
                  disabled={selecting}
                  onClick={() => turn(1)}
                >
                  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                    <path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </>
            )}

            {playing && phase === "browsing" && (
              <>
                <button
                  type="button"
                  className="booster-nav-btn left"
                  aria-label="Previous card"
                  disabled={cursor === 0 || revealBusy}
                  onClick={stepPrev}
                >
                  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                    <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`booster-nav-btn right${atHiddenCard ? " reveal" : ""}`}
                  aria-label={atHiddenCard ? "Reveal card" : "Next card"}
                  disabled={revealBusy}
                  onClick={stepNext}
                >
                  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                    <path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </>
            )}

            {playing && choosing && (
              <div className="booster-packbar">
                <button type="button" className="booster-cta ghost small" onClick={backToSelection}>
                  <span aria-hidden="true">↺</span> All packs <kbd className="key-hint">Backspace</kbd>
                </button>
                {activeDef && <span className="booster-status-pill">{activeDef.name}</span>}
              </div>
            )}

            <button
              type="button"
              className="dice-mute booster-mute"
              aria-label={muted ? "Unmute sound effects" : "Mute sound effects"}
              title={muted ? "Unmute sound effects" : "Mute sound effects"}
              onClick={() => setMuted(!muted)}
            >
              {muted ? "🔇" : "🔊"}
            </button>

            <div className="booster-stage-overlay-bottom">
              {screen === "select" && choosing && (
                <div className={`booster-revealed-actions${selecting && !preparing ? " leaving" : ""}`}>
                  <span className="booster-status-pill">
                    {preparing ? (
                      "Preparing pack..."
                    ) : (
                      <>
                        <strong>{focusIndex + 1}</strong> / {packDefs.length} · <kbd className="key-hint">←</kbd>
                        <kbd className="key-hint">→</kbd> or <kbd className="key-hint">A</kbd>
                        <kbd className="key-hint">D</kbd> to turn · click a pack
                      </>
                    )}
                  </span>
                  <button type="button" className="booster-cta" disabled={selecting} onClick={pickPack}>
                    Choose pack <kbd className="key-hint">Space</kbd>
                  </button>
                </div>
              )}
              {playing && phase === "sealed" && (
                <button type="button" className="booster-cta" onClick={triggerOpenPack}>
                  Rip open pack <kbd className="key-hint">Space</kbd>
                </button>
              )}
              {playing && phase === "ripping" && (
                <div className="booster-revealed-actions">
                  <span className="booster-status-pill">Unsealing foil...</span>
                  <button type="button" className="booster-cta ghost" onClick={skipToLineup}>
                    Skip <kbd className="key-hint">Space</kbd>
                  </button>
                </div>
              )}
              {playing && phase === "browsing" && (
                <div className="booster-revealed-actions">
                  <span className="booster-status-pill">
                    {revealBusy ? (
                      "Revealing..."
                    ) : atRevealedSpecial ? (
                      cursor === count - 1 ? (
                        <>
                          <strong>Rare card</strong> · <kbd className="key-hint">←</kbd> back, or{" "}
                          <kbd className="key-hint">→</kbd> / <kbd className="key-hint">Space</kbd> for all cards
                        </>
                      ) : (
                        <>
                          <strong>Rare card</strong> · <kbd className="key-hint">←</kbd> back, or{" "}
                          <kbd className="key-hint">→</kbd> for the next card
                        </>
                      )
                    ) : atHiddenCard ? (
                      <>
                        <strong>Rare card</strong> · press <kbd className="key-hint">→</kbd> or click it to reveal
                      </>
                    ) : (
                      <>
                        Card <strong>{cursor + 1}</strong> of {count} · <kbd className="key-hint">←</kbd>
                        <kbd className="key-hint">→</kbd> or <kbd className="key-hint">A</kbd>
                        <kbd className="key-hint">D</kbd> to browse
                      </>
                    )}
                  </span>
                  {!revealBusy && (
                    <button type="button" className="booster-cta ghost" onClick={skipToLineup}>
                      Skip to all cards <kbd className="key-hint">Space</kbd>
                    </button>
                  )}
                </div>
              )}
              {playing && phase === "revealed" && (
                <div className="booster-revealed-actions">
                  <span className="booster-status-pill">
                    {revealBusy ? (
                      "Revealing..."
                    ) : hiddenCount > 0 ? (
                      <>
                        Pack Total: <strong>??? PTS</strong> · {hiddenCount === 1 ? "One card is" : `${hiddenCount} cards are`} still
                        face-down: click {hiddenCount === 1 ? "it" : "one"} or press Space to reveal
                      </>
                    ) : (
                      <>
                        Pack Total: <strong>{totalPackPoints} PTS</strong> · Click a card to inspect &amp; drag to spin
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    className="booster-cta"
                    disabled={revealBusy || preparing}
                    onClick={nextGoesToMenu ? backToSelection : spawnNextPack}
                  >
                    {preparing ? "Preparing pack..." : nextGoesToMenu ? "Choose next pack" : "Next pack ↻"}{" "}
                    {hiddenCount === 0 && !preparing && <kbd className="key-hint">Space</kbd>}
                  </button>
                </div>
              )}
            </div>
          </div>

          {playing && phase === "revealed" && (
            <div className="booster-pull-strip" aria-label="Cards pulled from this pack">
              {packCards.map((card, idx) => {
                const hidden = hiddenAt(idx);
                return (
                  <button
                    type="button"
                    key={`${idx}:${card.id}`}
                    className={`booster-pull-chip ${focusedIndex === idx ? "active" : ""} ${hidden ? "mystery" : ""}`}
                    style={hidden ? undefined : { borderColor: card.tierColor }}
                    disabled={revealBusy}
                    onClick={() => selectCard(focusedIndex === idx ? null : idx)}
                  >
                    {hidden ? (
                      <>
                        <span className="chip-tier">T?</span>
                        <strong>Mystery card</strong>
                        <small>Click to reveal</small>
                      </>
                    ) : (
                      <>
                        <span className="chip-tier" style={{ color: card.tierColor }}>
                          {tierLabel(card)}
                        </span>
                        <strong>{card.name}</strong>
                        <small>{card.points} pts</small>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {playing && focusedCard && showFocusBanner && (
            <div className="booster-focus-banner" style={{ borderColor: focusedCard.tierColor }}>
              <div>
                <p className="eyebrow" style={{ color: focusedCard.tierColor }}>
                  INSPECTING CARD #{(focusedIndex ?? 0) + 1} · {focusedCard.isTodo ? "TODO CARD" : `TIER ${tierLabel(focusedCard)}`}
                </p>
                <h3>
                  {focusedCard.name} {focusedCard.context ? <span>({focusedCard.context})</span> : null}
                </h3>
              </div>
              <div className="booster-focus-right">
                <strong>{focusedCard.points} PTS</strong>
                <button type="button" onClick={() => selectCard(null)}>
                  Return to fan
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="booster-stage-placeholder">
          <p>{loading || preparing || packDefs.length === 1 ? "Loading board cards..." : "No cards found on the board."}</p>
        </div>
      )}
    </section>
  );
}
