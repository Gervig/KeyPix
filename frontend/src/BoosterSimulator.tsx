import { useEffect, useMemo, useState } from "react";
import { boosterConfig, buildBoosterCardData, type BoosterCardData } from "./booster/boosterConfig";
import { BoosterCardPreview } from "./booster/BoosterCardPreview";
import { assetUrl, type ImageResult } from "./imageShared";

type BoardData = { grid: string[][]; todos: string[]; revision: number };
const API = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

export function BoosterSimulator({ onBack }: { onBack: () => void }) {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [loading, setLoading] = useState(true);
  const [sampleIndex, setSampleIndex] = useState(0);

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

  const activeCard = allCards.length > 0 ? allCards[sampleIndex % allCards.length] : null;
  const loadedImages = Object.values(images).filter(Boolean).length;

  return (
    <section className="booster-page">
      <button type="button" className="back-button" onClick={onBack}>
        ← All games
      </button>
      <div className="booster-heading">
        <div>
          <p className="eyebrow">KEYPIX ARCADE · STEP 2 CARD PREVIEW</p>
          <h1>
            Booster pack <em>simulator.</em>
          </h1>
        </div>
        <div className="booster-meta">
          <span>Model path: <code>{boosterConfig.packModelUrl}</code></span>
          <span>{loading ? "Loading board..." : `${allCards.length} cards · ${loadedImages} images ready`}</span>
        </div>
      </div>

      {activeCard ? (
        <div className="booster-preview-layout">
          <div className="booster-preview-stage">
            <BoosterCardPreview card={activeCard} />
            <p className="booster-preview-hint">Drag to rotate 3D card · Inspect front stats &amp; KeyPix back</p>
          </div>
          <aside className="booster-preview-controls">
            <p className="eyebrow">CARD INSPECTOR</p>
            <h2>{activeCard.name}</h2>
            <p className="booster-preview-context">{activeCard.context || "No parenthetical context"}</p>
            <div className="booster-stat-pills">
              <span style={{ borderColor: activeCard.tierColor, color: activeCard.tierColor }}>
                Tier T{activeCard.tier} / T{activeCard.maxTier}
              </span>
              <span className="pts">{activeCard.points} PTS</span>
            </div>
            <div className="booster-preview-buttons">
              <button
                type="button"
                onClick={() => setSampleIndex((i) => (i - 1 + allCards.length) % allCards.length)}
              >
                ← Prev card
              </button>
              <button
                type="button"
                onClick={() => setSampleIndex(Math.floor(Math.random() * allCards.length))}
              >
                Random card ↻
              </button>
              <button
                type="button"
                onClick={() => setSampleIndex((i) => (i + 1) % allCards.length)}
              >
                Next card →
              </button>
            </div>
            <p className="booster-step-note">
              Step 2 ready: 3D procedural card mesh + dynamic canvas textures + blue-to-yellow tier borders. Ready for Step 3 (3D Booster Pack Rip &amp; Reveal Stage).
            </p>
          </aside>
        </div>
      ) : (
        <div className="booster-stage-placeholder">
          <p>{loading ? "Loading board cards..." : "No cards found on the board."}</p>
        </div>
      )}
    </section>
  );
}
