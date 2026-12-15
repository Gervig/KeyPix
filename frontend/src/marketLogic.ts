export type MarketConfig = {
  startingCurrency: number;
  currencyName: string;
  cardsPerRow: number;
  rows: readonly { priceShare: number; tierMin: number; tierMax: number }[];
  minPoolSize: number;
  revealPointsBeforePurchase: boolean;
  highscoresKept: number;
};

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
