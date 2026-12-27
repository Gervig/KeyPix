import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { installAudioUnlock, isMuted, play, preloadSounds, setMuted, subscribeMuted } from "./booster/boosterAudio";
import { boosterConfig, buildBoosterCardData, type BoosterCardData } from "./booster/boosterConfig";
import { BoosterStageCanvas } from "./booster/BoosterStageCanvas";
import { boosterFlowReducer, firstHidden, initialFlowState, isHidden, spaceAction } from "./booster/boosterFlow";
import { mysteryIndices } from "./booster/boosterMystery";
import { assetUrl, type ImageResult } from "./imageShared";
import { useSpaceKey } from "./useSpaceKey";

type BoardData = { grid: string[][]; todos: string[]; revision: number };
const API = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

function drawPackCards(pool: BoosterCardData[], count: number): BoosterCardData[] {
  if (pool.length === 0) return [];
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.min(count, copy.length)).sort((a, b) => b.tier - a.tier);
}

export function BoosterSimulator({ onBack }: { onBack: () => void }) {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [loading, setLoading] = useState(true);

  const [packId, setPackId] = useState(1);
  const [drawnIds, setDrawnIds] = useState<string[]>([]);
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
        const queries = data.grid.flat().filter(Boolean);
        return fetch(`${API}/api/v1/images`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ queries }),
        })
          .then((res) => (res.ok ? res.json() : { results: {} }))
          .then((imgPayload: { results?: Record<string, ImageResult | null> }) => {
            if (active) setImages(imgPayload.results || {});
          });
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const allCards = useMemo<BoosterCardData[]>(() => {
    if (!board) return [];
    const size = board.grid.length;
    const list: BoosterCardData[] = [];
    board.grid.forEach((row, rIdx) => {
      row.forEach((fullName, cIdx) => {
        if (!fullName) return;
        const imgObj = images[fullName];
        const resolvedUrl = assetUrl(imgObj?.image_url || imgObj?.thumbnail_url) || null;
        list.push(buildBoosterCardData(fullName, rIdx, cIdx, size, resolvedUrl));
      });
    });
    return list;
  }, [board, images]);

  const cardById = useMemo(() => {
    const map = new Map<string, BoosterCardData>();
    allCards.forEach((card) => map.set(card.id, card));
    return map;
  }, [allCards]);

  useEffect(() => {
    if (allCards.length > 0 && drawnIds.length === 0) {
      setDrawnIds(drawPackCards(allCards, boosterConfig.cardsPerPack).map((c) => c.id));
    }
  }, [allCards, drawnIds.length]);

  const packCards = useMemo<BoosterCardData[]>(() => {
    return drawnIds
      .map((id) => cardById.get(id))
      .filter((c): c is BoosterCardData => Boolean(c));
  }, [drawnIds, cardById]);

  const count = packCards.length;

  const triggerOpenPack = useCallback(() => {
    if (phase !== "sealed" || count === 0) return;
    dispatch({ type: "open", count, mystery: mysteryIndices(packCards, boosterConfig.reveal.maxTier) });
    setPacksOpened((c) => c + 1);
  }, [phase, count, packCards]);

  const skipToLineup = useCallback(() => dispatch({ type: "skip" }), []);
  const stepNext = useCallback(() => dispatch({ type: "next", count }), [count]);
  const stepPrev = useCallback(() => dispatch({ type: "prev" }), []);
  const requestReveal = useCallback((index: number) => dispatch({ type: "requestReveal", index }), []);
  const selectCard = useCallback((index: number | null) => dispatch({ type: "focus", index, count }), [count]);
  const handleEmerged = useCallback(() => dispatch({ type: "emerged" }), []);
  const handleRevealed = useCallback(() => dispatch({ type: "revealComplete" }), []);

  const spawnNextPack = useCallback(() => {
    dispatch({ type: "reset" });
    setDrawnIds(drawPackCards(allCards, boosterConfig.cardsPerPack).map((c) => c.id));
    setPackId((id) => id + 1);
  }, [allCards]);

  const onSpace = useCallback(() => {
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
        spawnNextPack();
        break;
      default:
        break;
    }
  }, [flow, triggerOpenPack, skipToLineup, requestReveal, spawnNextPack]);

  // The mash guard keeps a quick second tap from skipping straight past what was just shown.
  useSpaceKey(count === 0 ? null : onSpace, {
    phase: `${phase}:${revealed.length}`,
    armDelayMs: phase === "revealed" ? 400 : phase === "ripping" ? 700 : phase === "browsing" ? 250 : 0,
  });

  // Browsing the stack: A / D or the left / right arrow keys.
  useEffect(() => {
    if (phase !== "browsing") return;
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
  }, [phase, stepNext, stepPrev]);

  // Special (rare) cards stay a secret, including their points, until each has been turned over.
  const hiddenAt = (i: number) => isHidden(flow, i);
  const hiddenCount = flow.mystery.filter((i) => !revealed.includes(i)).length;
  const totalPackPoints = packCards.reduce((sum, c, i) => (hiddenAt(i) ? sum : sum + c.points), 0);
  const focusedCard = focusedIndex !== null ? packCards[focusedIndex] ?? null : null;
  const showFocusBanner = focusedCard !== null && focusedIndex !== null && !hiddenAt(focusedIndex);
  const atHiddenCard = phase === "browsing" && hiddenAt(cursor);
  const atRevealedSpecial = phase === "browsing" && flow.mystery.includes(cursor) && !hiddenAt(cursor);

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

      {packCards.length > 0 ? (
        <div className="booster-sim-layout">
          <div className="booster-stage-shell">
            <BoosterStageCanvas
              packId={packId}
              cards={packCards}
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
              onRevealed={handleRevealed}
              onPackModelStatus={setUsingCustomPack}
            />

            {phase === "browsing" && (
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
              {phase === "sealed" && (
                <button type="button" className="booster-cta" onClick={triggerOpenPack}>
                  Rip open pack <kbd className="key-hint">Space</kbd>
                </button>
              )}
              {phase === "ripping" && (
                <div className="booster-revealed-actions">
                  <span className="booster-status-pill">Unsealing foil...</span>
                  <button type="button" className="booster-cta ghost" onClick={skipToLineup}>
                    Skip <kbd className="key-hint">Space</kbd>
                  </button>
                </div>
              )}
              {phase === "browsing" && (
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
              {phase === "revealed" && (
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
                  <button type="button" className="booster-cta" disabled={revealBusy} onClick={spawnNextPack}>
                    Next pack ↻ {hiddenCount === 0 && <kbd className="key-hint">Space</kbd>}
                  </button>
                </div>
              )}
            </div>
          </div>

          {phase === "revealed" && (
            <div className="booster-pull-strip" aria-label="Cards pulled from this pack">
              {packCards.map((card, idx) => {
                const hidden = hiddenAt(idx);
                return (
                  <button
                    type="button"
                    key={card.id}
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
                          T{card.tier}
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

          {focusedCard && showFocusBanner && (
            <div className="booster-focus-banner" style={{ borderColor: focusedCard.tierColor }}>
              <div>
                <p className="eyebrow" style={{ color: focusedCard.tierColor }}>
                  INSPECTING CARD #{(focusedIndex ?? 0) + 1} · TIER T{focusedCard.tier}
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
          <p>{loading ? "Loading board cards..." : "No cards found on the board."}</p>
        </div>
      )}
    </section>
  );
}
