import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { boosterConfig, buildBoosterCardData, type BoosterCardData } from "./booster/boosterConfig";
import { BoosterStageCanvas, type PackPhase } from "./booster/BoosterStageCanvas";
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
  const [phase, setPhase] = useState<PackPhase>("sealed");
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [packsOpened, setPacksOpened] = useState(0);
  const [usingCustomPack, setUsingCustomPack] = useState<boolean | null>(null);
  const ripTimerRef = useRef<number | null>(null);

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

  useEffect(() => {
    return () => {
      if (ripTimerRef.current !== null) window.clearTimeout(ripTimerRef.current);
    };
  }, []);

  const triggerOpenPack = useCallback(() => {
    if (phase !== "sealed" || packCards.length === 0) return;
    setPhase("ripping");
    setFocusedIndex(null);
    if (ripTimerRef.current !== null) window.clearTimeout(ripTimerRef.current);
    ripTimerRef.current = window.setTimeout(() => {
      setPhase("revealed");
      setPacksOpened((c) => c + 1);
    }, 750);
  }, [phase, packCards.length]);

  const spawnNextPack = useCallback(() => {
    if (ripTimerRef.current !== null) window.clearTimeout(ripTimerRef.current);
    setFocusedIndex(null);
    setPhase("sealed");
    setDrawnIds(drawPackCards(allCards, boosterConfig.cardsPerPack).map((c) => c.id));
    setPackId((id) => id + 1);
  }, [allCards]);

  useSpaceKey(
    packCards.length === 0
      ? null
      : phase === "sealed"
      ? triggerOpenPack
      : phase === "revealed"
      ? spawnNextPack
      : () => undefined,
    { phase: phase === "revealed" ? "end" : "run", armDelayMs: phase === "revealed" ? 400 : 0 },
  );

  const totalPackPoints = packCards.reduce((sum, c) => sum + c.points, 0);
  const focusedCard = focusedIndex !== null ? packCards[focusedIndex] ?? null : null;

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
              focusedIndex={focusedIndex}
              onRipComplete={triggerOpenPack}
              onSelectCard={setFocusedIndex}
              onPackModelStatus={setUsingCustomPack}
            />

            <div className="booster-stage-overlay-bottom">
              {phase === "sealed" && (
                <button type="button" className="booster-cta" onClick={triggerOpenPack}>
                  Rip open pack <kbd className="key-hint">Space</kbd>
                </button>
              )}
              {phase === "ripping" && <span className="booster-status-pill">Unsealing foil...</span>}
              {phase === "revealed" && (
                <div className="booster-revealed-actions">
                  <span className="booster-status-pill">
                    Pack Total: <strong>{totalPackPoints} PTS</strong> · Click a card to inspect &amp; drag to spin
                  </span>
                  <button type="button" className="booster-cta" onClick={spawnNextPack}>
                    Next pack ↻ <kbd className="key-hint">Space</kbd>
                  </button>
                </div>
              )}
            </div>
          </div>

          {phase === "revealed" && (
            <div className="booster-pull-strip" aria-label="Cards pulled from this pack">
              {packCards.map((card, idx) => (
                <button
                  type="button"
                  key={card.id}
                  className={`booster-pull-chip ${focusedIndex === idx ? "active" : ""}`}
                  style={{ borderColor: card.tierColor }}
                  onClick={() => setFocusedIndex(focusedIndex === idx ? null : idx)}
                >
                  <span className="chip-tier" style={{ color: card.tierColor }}>
                    T{card.tier}
                  </span>
                  <strong>{card.name}</strong>
                  <small>{card.points} pts</small>
                </button>
              ))}
            </div>
          )}

          {focusedCard && (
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
                <button type="button" onClick={() => setFocusedIndex(null)}>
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
