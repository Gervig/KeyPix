/**
 * Market balance simulation. Run from the frontend folder:  npx vite-node scripts/marketBalance.ts [games] [noise]
 *
 * An "experienced" player knows the tiers roughly (perceived points = true points + noise) and always picks the
 * basket that looks best under the budget. For every number of cards k the simulation finds the basket the player
 * would pick with exactly k cards and records its real score, averaged over many seeded markets. The Market
 * multipliers in gameConfig are chosen so that this average, after the multiplier, is the same for every k.
 */
import { gameConfig } from "../src/gameConfig";
import { buildMarket, type MarketConfig } from "../src/marketLogic";
import { seededRandom } from "../src/random";

const config = gameConfig.market as unknown as MarketConfig;
const games = Number(process.argv[2] ?? 3000);
const noise = Number(process.argv[3] ?? 4);
const grid = Array.from({ length: 20 }, (_, r) => Array.from({ length: 20 }, (_, c) => `C${r}-${c}`));
const maxCards = Math.floor(config.startingCurrency / Math.min(...config.rows.map((row) => Math.round(config.startingCurrency * row.priceShare))));

function gaussian(random: () => number) {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
}

/** Best basket with exactly k cards: maximises perceived value, returns the TRUE points of that basket (or null). */
function bestWithExactly(cards: { price: number; perceived: number; points: number }[], budget: number, k: number): number | null {
  const unit = 50;
  const cap = Math.floor(budget / unit);
  const neg = -Infinity;
  const value: number[][] = Array.from({ length: k + 1 }, () => Array(cap + 1).fill(neg));
  const real: number[][] = Array.from({ length: k + 1 }, () => Array(cap + 1).fill(0));
  value[0][0] = 0;
  for (const card of cards) {
    const price = Math.round(card.price / unit);
    for (let count = k; count >= 1; count -= 1) {
      for (let spent = cap; spent >= price; spent -= 1) {
        const before = value[count - 1][spent - price];
        if (before === neg) continue;
        if (before + card.perceived > value[count][spent]) {
          value[count][spent] = before + card.perceived;
          real[count][spent] = real[count - 1][spent - price] + card.points;
        }
      }
    }
  }
  let bestAt = -1;
  for (let spent = 0; spent <= cap; spent += 1) {
    if (value[k][spent] !== neg && (bestAt < 0 || value[k][spent] > value[k][bestAt])) bestAt = spent;
  }
  return bestAt < 0 ? null : real[k][bestAt];
}

export function simulate(players: { label: string; noise: number }[]) {
  const results: Record<string, number[]> = {};
  const picks: Record<string, number[]> = {};
  for (const player of players) {
    results[player.label] = Array(maxCards + 1).fill(0);
    picks[player.label] = Array(maxCards + 1).fill(0);
  }
  for (let game = 0; game < games; game += 1) {
    const market = buildMarket(grid, `sim-${game}`, config);
    const rng = seededRandom(`noise-${game}`);
    const cards = market.rows.flat();
    for (const player of players) {
      const seen = cards.map((card) => ({ price: card.price, points: card.points, perceived: card.points + player.noise * gaussian(rng) }));
      for (let k = 2; k <= maxCards; k += 1) {
        const real = bestWithExactly(seen, config.startingCurrency, k);
        if (real !== null) results[player.label][k] += real;
      }
    }
  }
  for (const player of players) for (let k = 2; k <= maxCards; k += 1) results[player.label][k] /= games;
  return results;
}

const players = [{ label: `perfect (noise 0)`, noise: 0 }, { label: `experienced (noise ${noise})`, noise }];
const results = simulate(players);
console.log(`${games} markets, budget ${config.startingCurrency}, max ${maxCards} cards`);
for (const player of players) {
  const average = results[player.label];
  const base = average[2];
  console.log(`\n${player.label}: average real score of the best basket with exactly k cards`);
  for (let k = 2; k <= maxCards; k += 1) {
    console.log(`  k=${k}: avg ${average[k].toFixed(1)}   multiplier to match k=2: ${(base / average[k]).toFixed(2)}`);
  }
}

// Suggested table: the best basket size (k >= minCards + 1) sets the target; smaller targets are never penalised.
{
  const average = results[players[1].label];
  const minCards = config.minCards;
  const peak = Math.max(...average.slice(minCards + 1, maxCards + 1));
  const table = [1];
  for (let k = minCards + 1; k <= maxCards; k += 1) {
    if (average[k] > 0) table.push(Math.max(table[table.length - 1], Math.round((peak / average[k]) * 100) / 100));
  }
  console.log(`\nSuggested cardMultipliers (for ${minCards}, ${minCards + 1}, ... cards): [${table.join(", ")}]`);
}
