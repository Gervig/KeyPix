import { pointsOf, tierOf } from "./boardLayout";
import { seededRandom } from "./random";

export type FateSlot = { name: string; rank: number };
export type FateGame = { id: string; title: string; description: string; slots: FateSlot[]; created_at?: string };
export type FateCard = { name: string; row: number; col: number; tier: number; points: number };
export type FateMode = "random" | "contextualized";
export type FatePool = { cards: FateCard[]; context: string | null };

/** The text in the first parentheses of a card name, e.g. "Sandy (SDV)" -> "SDV". Cards without one have no context. */
export function contextOf(name: string): string | null {
  const match = name.match(/\(([^()]*)\)/);
  const context = match?.[1]?.trim();
  return context ? context : null;
}

export function snapshotFateCards(grid: string[][]): FateCard[] {
  const size = grid.length;
  const cards: FateCard[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < (grid[row]?.length || 0); col += 1) {
      const name = grid[row][col];
      if (name) cards.push({ name, row, col, tier: tierOf(row, col, size), points: pointsOf(row, col, size) });
    }
  }
  // A card must never be in a pool twice, even if the board lists a name more than once (keep its best slot).
  const best = new Map<string, FateCard>();
  for (const card of cards) {
    const key = card.name.trim().toLowerCase();
    const known = best.get(key);
    if (!known || card.tier < known.tier) best.set(key, card);
  }
  return [...best.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.row - b.row || a.col - b.col));
}

/** Context groups (case-insensitive) that hold at least `minSize` cards, in a stable order. */
export function contextGroups(cards: FateCard[], minSize: number): { context: string; cards: FateCard[] }[] {
  const groups = new Map<string, { context: string; cards: FateCard[] }>();
  for (const card of cards) {
    const context = contextOf(card.name);
    if (!context) continue;
    const key = context.toLowerCase();
    const group = groups.get(key) ?? { context, cards: [] };
    group.cards.push(card);
    groups.set(key, group);
  }
  return [...groups.values()]
    .filter((group) => group.cards.length >= minSize)
    .sort((a, b) => (a.context.toLowerCase() < b.context.toLowerCase() ? -1 : 1));
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const copy = items.slice();
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

/** n cards, each from a different part of the tier range (best band .. worst band), so the pool is clearly tiered. */
function spreadAcrossTiers(cards: FateCard[], count: number, random: () => number): FateCard[] {
  const byTier = new Map<number, FateCard[]>();
  for (const card of cards) byTier.set(card.tier, [...(byTier.get(card.tier) ?? []), card]);
  const tiers = [...byTier.keys()].sort((a, b) => a - b);
  const picked: FateCard[] = [];
  for (let band = 0; band < count; band += 1) {
    const start = Math.floor((band * tiers.length) / count);
    const end = Math.max(start + 1, Math.floor(((band + 1) * tiers.length) / count));
    const tier = tiers[start + Math.floor(random() * (end - start))];
    const options = byTier.get(tier) ?? [];
    picked.push(options[Math.floor(random() * options.length)]);
  }
  return picked;
}

/** n cards from one context, preferring different tiers (cards of equal tier are only used when there are no others). */
function distinctTierPick(cards: FateCard[], count: number, random: () => number): FateCard[] {
  const order = shuffled(cards, random);
  const picked: FateCard[] = [];
  const tiers = new Set<number>();
  for (const card of order) {
    if (picked.length === count) break;
    if (!tiers.has(card.tier)) {
      tiers.add(card.tier);
      picked.push(card);
    }
  }
  for (const card of order) {
    if (picked.length === count) break;
    if (!picked.includes(card)) picked.push(card);
  }
  return picked;
}

/** Draws the pool of cards for a round (same seed -> same pool). Returns null if the board cannot supply it. */
export function drawPool(grid: string[][], count: number, seed: string, mode: FateMode, context: string | null = null): FatePool | null {
  const cards = snapshotFateCards(grid);
  const random = seededRandom(`fate:${mode}:${count}:${seed}`);
  if (mode === "random") {
    if (new Set(cards.map((card) => card.tier)).size < count) return null;
    return { cards: shuffled(spreadAcrossTiers(cards, count, random), random), context: null };
  }
  const groups = contextGroups(cards, count);
  if (!groups.length) return null;
  const chosen = context ? groups.find((group) => group.context.toLowerCase() === context.toLowerCase()) : undefined;
  const group = chosen ?? groups[Math.floor(random() * groups.length)];
  return { cards: shuffled(distinctTierPick(group.cards, count, random), random), context: group.context };
}

/** Context groups that have enough cards for a game with `count` slots, for the context dropdown. */
export function fittingContexts(grid: string[][], count: number): { context: string; size: number }[] {
  return contextGroups(snapshotFateCards(grid), count).map((group) => ({ context: group.context, size: group.cards.length }));
}

/** Can a contextualized game with this many slots be played on this board? */
export function canPlayContextualized(grid: string[][], count: number): boolean {
  return contextGroups(snapshotFateCards(grid), count).length > 0;
}

export type SlotVerdict = { slot: number; ideal: FateCard; correct: boolean };

/**
 * Ideal assignment: the best card (most points) goes to rank 1, the next best to rank 2, ... Slots that share a rank
 * share their cards (any order is fine within the group), and equally valued cards count as a match too.
 * `placed[i]` is the card the player put in slot i. Returns one verdict per slot, in slot order.
 */
export function evaluate(slots: FateSlot[], placed: FateCard[]): SlotVerdict[] {
  const bySlotOrder = slots.map((slot, index) => ({ slot, index }))
    .sort((a, b) => a.slot.rank - b.slot.rank || a.index - b.index);
  const cardsBest = placed.slice().sort((a, b) => b.points - a.points || (a.name < b.name ? -1 : 1));
  const verdicts: SlotVerdict[] = new Array(slots.length);
  let position = 0;
  while (position < bySlotOrder.length) {
    let end = position;
    while (end < bySlotOrder.length && bySlotOrder[end].slot.rank === bySlotOrder[position].slot.rank) end += 1;
    const group = bySlotOrder.slice(position, end);
    const pool = cardsBest.slice(position, end);
    const open: typeof group = [];
    // 1) the player's own card is one of the group's ideal cards
    for (const entry of group) {
      const own = placed[entry.index];
      const at = pool.findIndex((card) => card.name === own.name);
      if (at >= 0) {
        verdicts[entry.index] = { slot: entry.index, ideal: pool.splice(at, 1)[0], correct: true };
      } else {
        open.push(entry);
      }
    }
    // 2) a different card of the same value is just as good
    const stillOpen: typeof group = [];
    for (const entry of open) {
      const own = placed[entry.index];
      const at = pool.findIndex((card) => card.points === own.points);
      if (at >= 0) {
        verdicts[entry.index] = { slot: entry.index, ideal: pool.splice(at, 1)[0], correct: true };
      } else {
        stillOpen.push(entry);
      }
    }
    // 3) the rest get the remaining ideal cards
    for (const entry of stillOpen) {
      verdicts[entry.index] = { slot: entry.index, ideal: pool.shift() as FateCard, correct: false };
    }
    position = end;
  }
  return verdicts;
}

export function validateDraft(title: string, slots: FateSlot[]): string[] {
  const problems: string[] = [];
  if (!title.trim()) problems.push("Add a title.");
  if (slots.length < 2 || slots.length > 5) problems.push("A game needs 2 to 5 slots.");
  if (slots.some((slot) => !slot.name.trim())) problems.push("Every slot needs a name.");
  if (slots.some((slot) => !Number.isInteger(slot.rank) || slot.rank < 1 || slot.rank > 5)) problems.push("Slot numbers must be 1 to 5.");
  return problems;
}
