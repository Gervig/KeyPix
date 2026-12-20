export type MazeCard = { id: number; points: number };
export type MazeSlot = { position: number; distance: number };

function shuffled<T>(values: T[], random: () => number): T[] {
  const copy = values.slice();
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

/**
 * Places cards on the maze rings and returns position -> card id.
 *
 * "random": every card is equally likely anywhere.
 *
 * "balanced": the further a ring is from the centre, the better its cards. The cards are ranked by points and each
 * ring draws at random from its own slice of that ranking (ring 1 from the weakest part, the last ring from the
 * strongest part), with `ringOverlap` of extra range on both sides. Slicing by rank instead of by tier matters: the
 * diamond has very few slots in its lowest tiers, so a slice of the weak end spans many tiers and a different set of
 * cards every game, while the crowded middle tiers are covered by a narrow slice. Cards in neighbouring rings
 * overlap on purpose: a weak card can turn up one ring further out, and a strong one can sit near the start.
 */
export function assignMazeCards(
  cards: MazeCard[],
  slots: MazeSlot[],
  mode: "balanced" | "random",
  random: () => number,
  ringOverlap = 0.15,
): Map<number, number> {
  const result = new Map<number, number>();
  if (mode === "random") {
    const order = shuffled(cards, random);
    shuffled(slots, random).forEach((slot, index) => {
      if (order[index]) result.set(slot.position, order[index].id);
    });
    return result;
  }

  // Weakest first; equal points are ordered randomly so ties do not favour any card.
  const ranked = shuffled(cards, random).sort((a, b) => a.points - b.points);
  const total = ranked.length;
  const distances = Array.from(new Set(slots.map((slot) => slot.distance))).sort((a, b) => a - b);
  const used = new Set<number>();

  distances.forEach((distance, ring) => {
    const ringSlots = shuffled(slots.filter((slot) => slot.distance === distance), random);
    let overlap = ringOverlap;
    let pool: MazeCard[] = [];
    for (;;) {
      const low = Math.max(0, Math.floor((ring / distances.length - overlap) * total));
      const high = Math.min(total, Math.ceil(((ring + 1) / distances.length + overlap) * total));
      pool = ranked.slice(low, high).filter((card) => !used.has(card.id));
      if (pool.length >= ringSlots.length || (low === 0 && high === total)) break;
      overlap += 0.05;
    }
    shuffled(pool, random).slice(0, ringSlots.length).forEach((card, index) => {
      used.add(card.id);
      result.set(ringSlots[index].position, card.id);
    });
  });
  return result;
}

/**
 * How Maze Run counts combos.
 * - "adjacent": cards picked directly after each other with the same context form one selection (a combo).
 * - "forgiving": the contexts chosen during an attempt are tracked, so any card whose context was already chosen
 *   earlier in the attempt joins that selection (a combo) even when other cards were picked in between.
 */
export type ComboMode = "adjacent" | "forgiving";

/** Selections used by a path, given the context of every card on it (in order). */
export function selectionCount(contexts: string[], mode: ComboMode): number {
  if (mode === "forgiving") return new Set(contexts).size;
  return contexts.filter((context, index) => index === 0 || contexts[index - 1] !== context).length;
}

/** Does picking `next` after the cards with `earlier` contexts continue a combo? */
export function isComboStep(earlier: string[], next: string, mode: ComboMode): boolean {
  if (!earlier.length) return false;
  return mode === "forgiving" ? earlier.includes(next) : earlier[earlier.length - 1] === next;
}

/** The "COMBO xN" number: how many cards on the path (including the new one) share the new card's context. */
export function comboSize(earlier: string[], next: string): number {
  return earlier.filter((context) => context === next).length + 1;
}
