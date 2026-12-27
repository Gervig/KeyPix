/**
 * Which cards of a pack get the special face-down reveal: every card with tier <= `maxTier` (tier 1 is the rarest, so a
 * `maxTier` of 10 means T1-T10). Returns their indices in pack order; empty when `maxTier` is 0 or no card qualifies.
 */
export function mysteryIndices(cards: ReadonlyArray<{ tier: number }>, maxTier: number): number[] {
  const out: number[] = [];
  cards.forEach((card, i) => {
    if (card.tier <= maxTier) out.push(i);
  });
  return out;
}
