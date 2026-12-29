/**
 * Which cards of a pack get the special face-down reveal: every card with tier <= `maxTier` (tier 1 is the rarest, so a
 * `maxTier` of 10 means T1-T10). Returns their indices in pack order; empty when `maxTier` is 0 or no card qualifies.
 * A TODO card is not on the board and so never one of them, however small the board is.
 */
export function mysteryIndices(cards: ReadonlyArray<{ tier: number; isTodo?: boolean }>, maxTier: number): number[] {
  const out: number[] = [];
  cards.forEach((card, i) => {
    if (!card.isTodo && card.tier <= maxTier) out.push(i);
  });
  return out;
}
