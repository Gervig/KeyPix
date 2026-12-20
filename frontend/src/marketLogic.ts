import { pointsOf, tierOf } from "./boardLayout";
import { seededRandom } from "./random";

export type MarketConfig = {
  startingCurrency: number;
  currencyName: string;
  cardsPerRow: number;
  rows: readonly { priceShare: number; tierMin: number; tierMax: number }[];
  minPoolSize: number;
  revealPointsBeforePurchase: boolean;
  highscoresKept: number;
  /** Fewest cards a purchase must contain. */
  minCards: number;
  /** Score multiplier by number of cards: entry 0 is for minCards cards, entry 1 for minCards + 1, ... The last entry applies to every larger basket. */
  cardMultipliers: readonly number[];
};

export type MarketCard = {
  name: string;
  row: number;
  col: number;
  tier: number;
  points: number;
  price: number;
  marketRow: number;
  slot: number;
};

export type Market = { rows: MarketCard[][] };

export function marketCardKey(card: MarketCard): string {
  return `${card.row}:${card.col}`;
}

export function rowPrice(config: MarketConfig, marketRow: number): number {
  const row = config.rows[marketRow];
  return row ? Math.round(config.startingCurrency * row.priceShare) : 0;
}

function shuffle<T>(values: T[], random: () => number): T[] {
  const shuffled = values.slice();
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

export function buildMarket(
  grid: string[][],
  seed: string,
  config: MarketConfig,
): Market {
  const size = grid.length;
  const validTierMax = 2 * (size - 1) + 1;
  const requiredCards = config.cardsPerRow * config.rows.length;
  const candidates: Array<{ name: string; row: number; col: number; tier: number; points: number }> = [];

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < grid[row].length; col += 1) {
      const name = grid[row][col];
      if (!name) continue;
      candidates.push({
        name,
        row,
        col,
        tier: tierOf(row, col, size),
        points: pointsOf(row, col, size),
      });
    }
  }

  if (candidates.length < requiredCards) {
    throw new Error(`The board needs at least ${requiredCards} cards.`);
  }

  const rng = seededRandom(seed || "0");
  const used = new Set<string>();
  const rows: MarketCard[][] = [];

  for (let marketRow = 0; marketRow < config.rows.length; marketRow += 1) {
    const rowConfig = config.rows[marketRow];
    let tierMin = rowConfig.tierMin;
    let tierMax = rowConfig.tierMax;
    const targetPoolSize = Math.max(config.cardsPerRow, config.minPoolSize);
    let pool = candidates.filter((candidate) =>
      !used.has(`${candidate.row}:${candidate.col}`)
      && candidate.tier >= tierMin
      && candidate.tier <= tierMax,
    );

    while (pool.length < targetPoolSize && (tierMin > 1 || tierMax < validTierMax)) {
      tierMin = Math.max(1, tierMin - 1);
      tierMax = Math.min(validTierMax, tierMax + 1);
      pool = candidates.filter((candidate) =>
        !used.has(`${candidate.row}:${candidate.col}`)
        && candidate.tier >= tierMin
        && candidate.tier <= tierMax,
      );
    }

    if (pool.length < config.cardsPerRow) {
      const middle = (rowConfig.tierMin + rowConfig.tierMax) / 2;
      const extras = candidates
        .filter((candidate) => !used.has(`${candidate.row}:${candidate.col}`))
        .filter((candidate) => !pool.some((item) => item.row === candidate.row && item.col === candidate.col))
        .sort((a, b) => {
          const aDistance = a.tier < rowConfig.tierMin
            ? rowConfig.tierMin - a.tier
            : a.tier > rowConfig.tierMax
              ? a.tier - rowConfig.tierMax
              : Math.abs(a.tier - middle);
          const bDistance = b.tier < rowConfig.tierMin
            ? rowConfig.tierMin - b.tier
            : b.tier > rowConfig.tierMax
              ? b.tier - rowConfig.tierMax
              : Math.abs(b.tier - middle);
          return aDistance - bDistance || a.row - b.row || a.col - b.col;
        });
      pool.push(...extras.slice(0, config.cardsPerRow - pool.length));
    }

    const picked = drawEvenlyAcrossTiers(pool, config.cardsPerRow, rng);
    const marketCards = picked.map((candidate) => {
      used.add(`${candidate.row}:${candidate.col}`);
      return {
        name: candidate.name,
        row: candidate.row,
        col: candidate.col,
        tier: candidate.tier,
        points: candidate.points,
        price: rowPrice(config, marketRow),
        marketRow,
        slot: candidate.row * size + candidate.col,
      };
    });

    rows.push(shuffle(marketCards, rng));
  }

  return { rows };
}

/**
 * Draws `count` cards without repeats so that every tier in the pool is equally likely, whatever its size. The diamond
 * has far more cards in its middle tiers; a plain random draw would make every row average out near its middle tier
 * and hide the deals at either end of the row's range.
 */
export function drawEvenlyAcrossTiers<T extends { tier: number }>(pool: T[], count: number, rng: () => number): T[] {
  const remaining = pool.slice();
  const picked: T[] = [];
  while (picked.length < count && remaining.length) {
    const perTier = new Map<number, number>();
    remaining.forEach((card) => perTier.set(card.tier, (perTier.get(card.tier) || 0) + 1));
    const weights = remaining.map((card) => 1 / (perTier.get(card.tier) || 1));
    let roll = rng() * weights.reduce((sum, weight) => sum + weight, 0);
    let index = 0;
    while (index < remaining.length - 1 && roll >= weights[index]) {
      roll -= weights[index];
      index += 1;
    }
    picked.push(remaining.splice(index, 1)[0]);
  }
  return picked;
}

export function remainingBudget(
  market: Market,
  selectedKeys: ReadonlySet<string>,
  config: MarketConfig,
): number {
  let spent = 0;
  for (const row of market.rows) {
    for (const card of row) {
      if (selectedKeys.has(marketCardKey(card))) spent += card.price;
    }
  }
  return config.startingCurrency - spent;
}

/** Multiplier rewarding bigger baskets (see scripts/marketBalance.ts for how the table is derived). */
export function cardMultiplier(config: Pick<MarketConfig, "minCards" | "cardMultipliers">, count: number): number {
  const table = config.cardMultipliers;
  if (!table.length || count < config.minCards) return 1;
  return table[Math.min(count - config.minCards, table.length - 1)];
}

/** Final score of a basket: raw card points times the card-count multiplier, to one decimal. */
export function scoreOf(raw: number, count: number, config: Pick<MarketConfig, "minCards" | "cardMultipliers">): number {
  return Math.round(raw * cardMultiplier(config, count) * 10) / 10;
}

export function totalPoints(
  market: Market,
  selectedKeys: ReadonlySet<string>,
): number {
  let total = 0;
  for (const row of market.rows) {
    for (const card of row) {
      if (selectedKeys.has(marketCardKey(card))) total += card.points;
    }
  }
  return total;
}

/**
 * Best score reachable within `budget`. With a config, the card-count multiplier (and minimum basket size) is taken
 * into account; without one it is the plain best raw points.
 */
export function bestAffordableScore(market: Market, budget: number, config?: Pick<MarketConfig, "minCards" | "cardMultipliers">): number {
  const cards = market.rows.flat();
  const size = Math.floor(budget) + 1;
  const maxCount = config ? cards.length : 0;
  if (!config) {
    const dp = Array.from({ length: size }, () => 0);
    for (const card of cards) {
      for (let remaining = dp.length - 1; remaining >= card.price; remaining -= 1) {
        dp[remaining] = Math.max(dp[remaining], dp[remaining - card.price] + card.points);
      }
    }
    return dp.reduce((best, points) => Math.max(best, points), 0);
  }
  // best[count][spent] = most raw points with exactly `count` cards costing at most `spent`
  const best = Array.from({ length: maxCount + 1 }, (_, count) => Array.from({ length: size }, () => (count === 0 ? 0 : -Infinity)));
  for (const card of cards) {
    for (let count = maxCount; count >= 1; count -= 1) {
      for (let spent = size - 1; spent >= card.price; spent -= 1) {
        const before = best[count - 1][spent - card.price];
        if (before + card.points > best[count][spent]) best[count][spent] = before + card.points;
      }
    }
  }
  let top = 0;
  for (let count = Math.max(1, config.minCards); count <= maxCount; count += 1) {
    const raw = Math.max(...best[count]);
    if (raw > -Infinity) top = Math.max(top, scoreOf(raw, count, config));
  }
  return top;
}

export function validateMarketConfig(config: MarketConfig, boardSize: number): string[] {
  const problems: string[] = [];
  const validTierMax = 2 * (boardSize - 1) + 1;

  if (!Array.isArray(config.rows) || config.rows.length === 0) {
    problems.push("Market needs at least one row.");
  }
  if (!Number.isFinite(config.startingCurrency) || config.startingCurrency <= 0) {
    problems.push("startingCurrency must be positive.");
  }
  if (!Number.isInteger(config.cardsPerRow) || config.cardsPerRow <= 0) {
    problems.push("cardsPerRow must be a positive integer.");
  }

  if (!Number.isInteger(config.minCards) || config.minCards < 1) {
    problems.push("minCards must be a positive integer.");
  }
  if (!Array.isArray(config.cardMultipliers) || config.cardMultipliers.length === 0
    || config.cardMultipliers.some((value) => !Number.isFinite(value) || value <= 0)) {
    problems.push("cardMultipliers must be a non-empty list of positive numbers.");
  }

  config.rows.forEach((row, index) => {
    if (!Number.isFinite(row.priceShare) || row.priceShare <= 0 || row.priceShare > 1) {
      problems.push(`Market row ${index + 1} priceShare must be greater than 0 and at most 1.`);
    }
    if (row.tierMin > row.tierMax) {
      problems.push(`Market row ${index + 1} tierMin must not exceed tierMax.`);
    }
    if (!Number.isInteger(row.tierMin) || !Number.isInteger(row.tierMax)
      || row.tierMin < 1 || row.tierMax > validTierMax) {
      problems.push(`Market row ${index + 1} tiers must be within 1..${validTierMax}.`);
    }
  });

  return problems;
}
