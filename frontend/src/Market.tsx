import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useSpaceKey } from "./useSpaceKey";
import { API, fetchJson, getBoard, type BoardData } from "./boardApi";
import { gameConfig } from "./gameConfig";
import { RemoteImage, assetUrl, type ImageResult } from "./imageShared";
import {
  bestAffordableScore,
  cardMultiplier,
  scoreOf,
  buildMarket,
  marketCardKey,
  remainingBudget,
  rowPrice,
  totalPoints,
  validateMarketConfig,
  type Market as MarketData,
  type MarketCard,
} from "./marketLogic";

type MarketHighscore = { seed: string; score: number };
const HIGHSCORE_KEY = "keypix-market-highscores";

function randomSeed() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function readHighscores(): MarketHighscore[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(HIGHSCORE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((item) =>
      item && typeof item.seed === "string" && Number.isFinite(item.score),
    ) : [];
  } catch {
    return [];
  }
}

export function Market({ onBack }: { onBack: () => void }) {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [boardLoading, setBoardLoading] = useState(true);
  const [boardError, setBoardError] = useState("");
  const [images, setImages] = useState<Record<string, ImageResult | null>>({});
  const [imagesLoading, setImagesLoading] = useState(false);
  const [seed, setSeed] = useState(randomSeed);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [ended, setEnded] = useState(false);
  const endedRef = useRef(false);
  const [highscores, setHighscores] = useState<MarketHighscore[]>(readHighscores);
  const config = gameConfig.market;

  useEffect(() => {
    setBoardLoading(true);
    getBoard()
      .then((next) => {
        setBoard(next);
        setBoardError("");
      })
      .catch((error) => setBoardError(error instanceof Error ? error.message : "Could not load the board"))
      .finally(() => setBoardLoading(false));
  }, []);

  useEffect(() => {
    if (!board) return;
    const queries = board.grid.flat().filter(Boolean);
    setImagesLoading(true);
    fetchJson<{ results?: Record<string, ImageResult | null> }>(
      "market-images",
      `${API}/api/v1/images`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ queries }),
      },
    )
      .then((response) => setImages(response.results || {}))
      .catch(() => setImages({}))
      .finally(() => setImagesLoading(false));
  }, [board]);

  const problems = board ? validateMarketConfig(config, board.grid.length) : [];
  const marketResult = useMemo<{ market: MarketData | null; error: string }>(() => {
    if (!board || problems.length) return { market: null, error: "" };
    try {
      return { market: buildMarket(board.grid, seed || "0", config), error: "" };
    } catch (error) {
      return { market: null, error: error instanceof Error ? error.message : "Could not build the market" };
    }
  }, [board, seed, config, problems.join("|")]);
  const market = marketResult.market;
  const remaining = market ? remainingBudget(market, selected, config) : config.startingCurrency;
  const spent = config.startingCurrency - remaining;
  const spentShare = Math.min(100, (spent / config.startingCurrency) * 100);
  const rawPoints = market ? totalPoints(market, selected) : 0;
  const multiplier = cardMultiplier(config, selected.size);
  const resultPoints = scoreOf(rawPoints, selected.size, config);
  const enoughCards = selected.size >= config.minCards;
  const bestScore = market ? bestAffordableScore(market, config.startingCurrency, config) : 0;
  const achieved = bestScore > 0 ? Math.round((resultPoints / bestScore) * 100) : 0;

  function resetRound(nextSeed?: string) {
    setSeed(nextSeed ?? randomSeed());
    setSelected(new Set());
    setEnded(false);
    endedRef.current = false;
  }

  function changeSeed(value: string) {
    setSeed(value.replace(/[^0-9]/g, "").slice(0, 12));
    setSelected(new Set());
    setEnded(false);
    endedRef.current = false;
  }

  function toggleCard(card: MarketCard) {
    if (endedRef.current) return;
    const key = marketCardKey(card);
    setSelected((current) => {
      if (current.has(key)) {
        const next = new Set(current);
        next.delete(key);
        return next;
      }
      if (market && remainingBudget(market, current, config) - card.price < 0) return current;
      const next = new Set(current);
      next.add(key);
      return next;
    });
  }

  function purchase() {
    if (endedRef.current || selected.size < config.minCards || remaining < 0 || !market) return;
    endedRef.current = true;
    setEnded(true);
    const score = scoreOf(totalPoints(market, selected), selected.size, config);
    setHighscores((current) => {
      const bySeed = new Map(current.map((entry) => [entry.seed, entry]));
      const previous = bySeed.get(seed);
      if (!previous || score > previous.score) bySeed.set(seed, { seed, score });
      const next = [...bySeed.values()]
        .sort((a, b) => b.score - a.score || a.seed.localeCompare(b.seed)
        )
        .slice(0, config.highscoresKept);
      try { sessionStorage.setItem(HIGHSCORE_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }

  // Space: after purchasing, start a new round with a new seed.
  useSpaceKey(ended ? () => resetRound() : null, { phase: "end", armDelayMs: 600 });

  return <section className="market-page">
    <button type="button" className="back-button" onClick={onBack}>← All games</button>
    <div className="market-heading">
      <div><p className="eyebrow">MARKET</p><h1>Spend <em>wisely.</em></h1></div>
      <div className="maze-seed-bar">
        <label>SEED<input value={seed} onChange={(event) => changeSeed(event.target.value)} /></label>
        <button type="button" onClick={() => resetRound()} aria-label="Generate new market seed">↻</button>
      </div>
    </div>

    {boardLoading
      ? <p className="empty-result" role="status">Loading board...</p>
      : boardError
        ? <div className="market-error"><p className="eyebrow">BOARD ERROR</p><strong>{boardError}</strong></div>
        : problems.length
          ? <div className="market-error"><p className="eyebrow">INVALID MARKET CONFIG</p>{problems.map((problem) => <p key={problem}>{problem}</p>)}</div>
          : marketResult.error
            ? <div className="market-error"><p className="eyebrow">MARKET ERROR</p><strong>{marketResult.error}</strong></div>
            : !market
              ? <p className="empty-result" role="status">Loading market...</p>
              : <>
                <div className="market-wallet" aria-live="polite">
                  <div><span>Remaining</span><strong>{remaining} {config.currencyName}</strong></div>
                  <div><span>Spent</span><b>{spent} {config.currencyName}</b></div>
                  <div><span>Cards</span><b>{selected.size}{multiplier !== 1 && <small className="market-multiplier"> ×{multiplier}</small>}</b></div>
                  <div className="market-wallet-bar" aria-label={`${spentShare.toFixed(0)} percent spent`}>
                    <span style={{ width: `${spentShare}%` }} />
                  </div>
                </div>

                {ended && <div className="game-end-panel market-end-panel">
                  <div className="market-end-summary">
                    <div><p className="eyebrow">PURCHASE COMPLETE</p><strong>{resultPoints}</strong><span>points</span></div>
                    <div className="market-end-stats">
                      <span>{selected.size} cards{multiplier !== 1 ? ` · ${rawPoints} pts × ${multiplier}` : ""}</span>
                      <span>{spent} spent</span>
                      <span>{remaining} left</span>
                      <b>Best {bestScore} · {achieved}% achieved</b>
                    </div>
                    <div className="market-end-actions">
                      <button type="button" onClick={() => resetRound()}>Play again ↻ <kbd className="key-hint">Space</kbd></button>
                      <button type="button" onClick={() => resetRound(seed)}>Replay this seed</button>
                    </div>
                  </div>
                </div>}

                <div className="market-scroll">
                      <div
                        className="market-board"
                        style={{
                          "--market-card-count": config.cardsPerRow,
                          "--market-row-count": config.rows.length,
                        } as CSSProperties}
                      >
                    {market.rows.map((row, marketRow) => {
                      const rowConfig = config.rows[marketRow];
                      return <section className={`market-row market-row-${marketRow + 1}`} key={marketRow}>
                        <div className="market-row-header">
                          <span>{rowPrice(config, marketRow)} {config.currencyName} · {Math.round(rowConfig.priceShare * 100)}%</span>
                          <b>Row {marketRow + 1}</b>
                        </div>
                        <div
                          className="market-card-grid"
                          style={{ gridTemplateColumns: `repeat(${config.cardsPerRow}, minmax(0, 1fr))` }}
                        >
                          {row.map((card) => {
                            const key = marketCardKey(card);
                            const isSelected = selected.has(key);
                            const unaffordable = !isSelected && remaining < card.price;
                            const source = assetUrl(images[card.name]?.thumbnail_url || images[card.name]?.image_url);
                            const showDetails = ended || config.revealPointsBeforePurchase;
                            return <button
                              type="button"
                              key={key}
                              className={`combo-card market-card ${isSelected ? "selected" : ""} ${ended && isSelected ? "purchased" : ""} ${ended && !isSelected ? "dimmed" : ""}`}
                              disabled={ended || (!isSelected && unaffordable)}
                              title={unaffordable ? "Not enough funds" : ended ? card.name : `${card.price} ${config.currencyName}`}
                              onClick={() => toggleCard(card)}
                            >
                              {source
                                ? <RemoteImage source={source} alt={card.name} className="combo-card-image" />
                                : <div className="combo-card-image combo-card-placeholder">{imagesLoading ? "Loading" : "No image"}</div>}
                              <span>{card.name}</span>
                              {isSelected && <b>✓</b>}
                              <em className="market-price-badge">{card.price}</em>
                              {showDetails && <em className="market-tier-badge">Tier {card.tier} · {card.points} pts</em>}
                            </button>;
                          })}
                        </div>
                      </section>;
                    })}
                  </div>
                </div>

                {!ended && <button
                  type="button"
                  className="market-purchase"
                  disabled={!enoughCards}
                  onClick={purchase}
                >{enoughCards ? "Purchase" : `Pick at least ${config.minCards} cards`}</button>}

                {!ended && <p className="market-multiplier-hint">Bonus for bigger baskets: {config.cardMultipliers.map((value, index) => `${config.minCards + index}${index === config.cardMultipliers.length - 1 ? "+" : ""} cards ×${value}`).join(" · ")}</p>}

                <aside className="maze-highscores market-highscores">
                  <p className="eyebrow">SESSION HIGHSCORES</p>
                  {highscores.length === 0
                    ? <p className="empty-result">No scores yet.</p>
                    : <>
                        {highscores[0] && <h2>Session best: {highscores[0].score} pts · seed {highscores[0].seed}</h2>}
                        {highscores.map((highscore, index) => <div className="maze-highscore-row" key={highscore.seed}>
                          <span>#{index + 1}</span><strong>{highscore.seed}</strong><b>{highscore.score} pts</b>
                        </div>)}
                      </>}
                </aside>
              </>}
  </section>;
}
