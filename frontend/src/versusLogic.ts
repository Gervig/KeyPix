import { pointsOf, tierOf } from "./boardLayout";
import { seededRandom } from "./random";

export type VersusCard = { name: string; row: number; col: number };
export type Guess = "left" | "equal" | "right";
export type Outcome = "left" | "equal" | "right";
export type VersusMode = "balanced" | "shuffle" | "timed";

function plainCompare(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function cardKey(card: VersusCard): string {
  return `${card.row}:${card.col}`;
}

function isUsed(card: VersusCard, used: ReadonlySet<string>): boolean {
  return used.has(cardKey(card)) || used.has(card.name);
}

export function snapshotCards(grid: string[][]): VersusCard[] {
  const cards: VersusCard[] = [];
  for (let row = 0; row < grid.length; row += 1) {
    for (let col = 0; col < (grid[row]?.length || 0); col += 1) {
      const name = grid[row][col];
      if (name) cards.push({ name, row, col });
    }
  }
  return cards.sort((left, right) => plainCompare(left.name, right.name)
    || left.row - right.row
    || left.col - right.col);
}

// Shuffle mode: two distinct cards, uniformly at random from the whole snapshot.
// No equal-tier bias and no "used" tracking, so a card can come back in later rounds.
function drawShufflePair(
  cards: VersusCard[],
  seed: string,
  round: number,
): [VersusCard, VersusCard] | null {
  if (cards.length < 2) return null;
  const random = seededRandom(`${seed}#${round}`);
  const firstIndex = Math.floor(random() * cards.length);
  const secondRaw = Math.floor(random() * (cards.length - 1));
  const secondIndex = secondRaw >= firstIndex ? secondRaw + 1 : secondRaw; // skip the first card
  return [cards[firstIndex], cards[secondIndex]];
}

export function drawPair(
  cards: VersusCard[],
  size: number,
  seed: string,
  round: number,
  used: ReadonlySet<string>,
  equalPairChance: number,
  mode: VersusMode = "balanced",
): [VersusCard, VersusCard] | null {
  if (mode === "shuffle" || mode === "timed") return drawShufflePair(cards, seed, round);
  const unused = cards.filter((card) => !isUsed(card, used));
  if (unused.length < 2) return null;

  // Fixed call order per round: equal-round roll, first pick, second pick, final orientation.
  const random = seededRandom(`${seed}#${round}`);
  let first: VersusCard;
  let second: VersusCard;

  const equalRoll = random();
  if (equalRoll < equalPairChance) {
    const tiers = new Map<number, VersusCard[]>();
    unused.forEach((card) => {
      const tier = tierOf(card.row, card.col, size);
      const tierCards = tiers.get(tier) || [];
      tierCards.push(card);
      tiers.set(tier, tierCards);
    });
    const qualifyingTiers = [...tiers.entries()]
      .filter(([, tierCards]) => tierCards.length >= 2)
      .sort(([left], [right]) => left - right);
    if (qualifyingTiers.length > 0) {
      const tierIndex = Math.floor(random() * qualifyingTiers.length);
      const tierCards = qualifyingTiers[Math.min(tierIndex, qualifyingTiers.length - 1)][1]
        .slice()
        .sort((left, right) => plainCompare(left.name, right.name)
          || left.row - right.row
          || left.col - right.col);
      const firstIndex = Math.floor(random() * tierCards.length);
      first = tierCards[firstIndex];
      const remaining = tierCards.filter((card) => cardKey(card) !== cardKey(first));
      const secondIndex = Math.floor(random() * remaining.length);
      second = remaining[Math.min(secondIndex, remaining.length - 1)];
    } else {
      const firstIndex = Math.floor(random() * unused.length);
      first = unused[firstIndex];
      const remaining = unused.filter((card) => cardKey(card) !== cardKey(first));
      const secondIndex = Math.floor(random() * remaining.length);
      second = remaining[Math.min(secondIndex, remaining.length - 1)];
    }
  } else {
    const firstIndex = Math.floor(random() * unused.length);
    first = unused[firstIndex];
    const remaining = unused.filter((card) => cardKey(card) !== cardKey(first));
    const secondIndex = Math.floor(random() * remaining.length);
    second = remaining[Math.min(secondIndex, remaining.length - 1)];
  }

  if (random() < 0.5) return [second, first];
  return [first, second];
}

export function outcomeOf(
  left: { row: number; col: number },
  right: { row: number; col: number },
  size: number,
): Outcome {
  const leftPoints = pointsOf(left.row, left.col, size);
  const rightPoints = pointsOf(right.row, right.col, size);
  if (leftPoints === rightPoints) return "equal";
  return leftPoints > rightPoints ? "left" : "right";
}

export function isCorrect(guess: Guess, outcome: Outcome): boolean {
  return guess === outcome;
}

export function scoreFor(
  mode: "roundsSurvived" | "correctGuesses",
  correct: boolean,
  livesAfter: number,
): number {
  if (mode === "correctGuesses") return correct ? 1 : 0;
  return livesAfter > 0 ? 1 : 0;
}

/** Timed mode: 1 point per correct guess, `equalPoints` for correctly spotting an equal pair. */
export function timedPoints(correct: boolean, outcome: Outcome, equalPoints: number): number {
  if (!correct) return 0;
  return outcome === "equal" ? equalPoints : 1;
}

export function findCard(
  grid: string[][],
  name: string,
): { row: number; col: number } | null {
  for (let row = 0; row < grid.length; row += 1) {
    for (let col = 0; col < (grid[row]?.length || 0); col += 1) {
      if (grid[row][col] === name) return { row, col };
    }
  }
  return null;
}
