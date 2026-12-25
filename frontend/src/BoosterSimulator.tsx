import { useEffect, useState } from "react";
import { boosterConfig } from "./booster/boosterConfig";
import type { ImageResult } from "./imageShared";

type BoardData = { grid: string[][]; todos: string[]; revision: number };
const API = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

export function BoosterSimulator({ onBack }: { onBack: () => void }) {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [loading, setLoading] = useState(true);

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

  const totalCards = board ? board.grid.flat().filter(Boolean).length : 0;
  const loadedImages = Object.values(images).filter(Boolean).length;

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
          <span>Model path: <code>{boosterConfig.packModelUrl}</code></span>
          <span>{loading ? "Loading board..." : `${totalCards} cards · ${loadedImages} images ready`}</span>
        </div>
      </div>
      <div className="booster-stage-placeholder">
        <p>Step 1 applied: Drop your <code>booster_pack.glb</code> into <code>frontend/public/models/booster/</code>. Ready for Step 2 (3D Card &amp; Dynamic Textures) and Step 3 (3D Stage &amp; Pack Opening).</p>
      </div>
    </section>
  );
}
