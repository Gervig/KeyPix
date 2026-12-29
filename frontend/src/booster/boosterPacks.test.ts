import { describe, expect, it } from "vitest";
import { boosterConfig, buildBoosterCardData, buildTodoCardData, tierLabel, type BoosterCardData } from "./boosterConfig";
import {
  accentForContext,
  buildPackDefs,
  describePack,
  drawCards,
  drawPackCards,
  drawRareCards,
  fillTemplate,
  initialPackIndex,
  normalizeHex,
  packSkinRequest,
  pickArtCard,
  safeFileName,
  stepIndex,
} from "./boosterPacks";
import { boosterPacksConfig, type BoosterPacksConfig, type BoosterRareDrawConfig } from "./boosterPacksConfig";

const SIZE = 6; // maxTier 11

/** Board cards of one context, spread over the board so they have different tiers. */
function boardCards(context: string, count: number, startCell = 0): BoosterCardData[] {
  return Array.from({ length: count }, (_, i) => {
    const cell = startCell + i;
    const name = context ? `${context} hero ${i} (${context})` : `Nameless ${startCell}-${i}`;
    return buildBoosterCardData(name, Math.floor(cell / SIZE) % SIZE, cell % SIZE, SIZE, `https://img/${name}.png`);
  });
}

function todoCards(context: string, count: number, startIndex = 0): BoosterCardData[] {
  return Array.from({ length: count }, (_, i) =>
    buildTodoCardData(context ? `${context} todo ${i} (${context})` : `Todo ${i}`, startIndex + i, SIZE, null),
  );
}

const names = (defs: ReturnType<typeof buildPackDefs>) => defs.map((d) => d.name);

describe("TODO cards", () => {
  it("are worth 0 points, sit one step below the lowest board tier and are not on the tier gradient", () => {
    const todo = buildTodoCardData("Link (Zelda)", 3, SIZE, null);
    expect(todo).toMatchObject({ isTodo: true, points: 0, tier: 12, maxTier: 11, context: "Zelda", id: "todo:3:Link (Zelda)" });
    expect(tierLabel(todo)).toBe("TODO");
    expect(todo.tierColor).not.toBe(buildBoosterCardData("x", 0, 0, SIZE, null).tierColor);
  });
  it("leave board cards untouched", () => {
    const card = buildBoosterCardData("Link (Zelda)", 0, 0, SIZE, null);
    expect(card.isTodo).toBe(false);
    expect(tierLabel(card)).toBe("T11".replace("11", String(card.tier)));
  });
});

describe("helpers", () => {
  it("fills placeholders and leaves unknown ones alone", () => {
    expect(fillTemplate("{context} Booster Pack", { context: "Zelda" })).toBe("Zelda Booster Pack");
    expect(fillTemplate("{CONTEXT} · {cards} CARDS {nope}", { CONTEXT: "ZELDA", cards: 5 })).toBe("ZELDA · 5 CARDS {nope}");
  });
  it("makes safe file names", () => {
    expect(safeFileName("Pokémon: Red/Blue")).toBe("Pokémon_ Red_Blue");
    expect(safeFileName('a<b>c|d?e*f"g\\h')).toBe("a_b_c_d_e_f_g_h");
    expect(safeFileName("Dots...")).toBe("Dots");
    expect(safeFileName("???")).toBe("___");
    expect(safeFileName("")).toBe("_");
  });
  it("accepts hex colours only", () => {
    expect(normalizeHex("#D6F25D")).toBe("#d6f25d");
    expect(normalizeHex("f0a")).toBe("#ff00aa");
    expect(normalizeHex("hotpink")).toBe("#d6f25d");
  });
  it("gives a context the same colour every time, and different contexts different colours", () => {
    expect(accentForContext("Zelda")).toBe(accentForContext("Zelda"));
    expect(accentForContext("Zelda")).toMatch(/^#[0-9a-f]{6}$/);
    expect(accentForContext("Zelda")).not.toBe(accentForContext("Mario"));
  });
  it("steps around the ring in both directions", () => {
    expect(stepIndex(0, -1, 5)).toBe(4);
    expect(stepIndex(4, 1, 5)).toBe(0);
    expect(stepIndex(2, 1, 5)).toBe(3);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
  it("starts at the last opened pack when it still exists", () => {
    const defs = buildPackDefs([...boardCards("A", 12), ...todoCards("", 2)]);
    expect(initialPackIndex(defs, "random")).toBe(1);
    expect(initialPackIndex(defs, "context-board:A")).toBe(2);
    expect(initialPackIndex(defs, "gone")).toBe(0);
    expect(initialPackIndex(defs, null)).toBe(0);
  });
});

describe("default and random packs", () => {
  const cards = [...boardCards("A", 6), ...todoCards("A", 4)];
  const defs = buildPackDefs(cards);

  it("the default pack pulls from the board only, the random pack also from the TODO list", () => {
    const def = defs.find((d) => d.id === "default")!;
    const random = defs.find((d) => d.id === "random")!;
    expect(def).toMatchObject({ name: "Default Booster Pack", boardCount: 6, todoCount: 0, imageName: "booster_image", cardCount: 5 });
    expect(random).toMatchObject({ name: "Random Booster Pack", boardCount: 6, todoCount: 4, imageName: "random_booster_image" });
    expect(def.poolIds).toHaveLength(6);
    expect(random.poolIds).toHaveLength(10);
    expect(random.poolIds.filter((id) => id.startsWith("todo:"))).toHaveLength(4);
  });

  it("come first, in that order", () => {
    expect(defs.slice(0, 2).map((d) => d.id)).toEqual(["default", "random"]);
  });

  it("leave out the random pack when there are no TODO cards (it would only copy the default pack)", () => {
    expect(buildPackDefs(boardCards("A", 6)).map((d) => d.id)).toEqual(["default"]);
  });

  it("have no card artwork of their own: they use their image file or the generated wrapper", () => {
    expect(defs[0].artCardId).toBeNull();
    expect(defs[1].artCardId).toBeNull();
  });

  it("can be switched off, and are left out when there is nothing to pull", () => {
    const off: BoosterPacksConfig = { ...boosterPacksConfig, default: { ...boosterPacksConfig.default, enabled: false } };
    expect(buildPackDefs(cards, off)[0].id).toBe("random");
    expect(buildPackDefs([])).toEqual([]);
    expect(buildPackDefs(todoCards("A", 3)).map((d) => d.id)).toEqual(["random"]);
  });

  it("hold fewer cards when the pool is small", () => {
    expect(buildPackDefs(boardCards("A", 3)).find((d) => d.id === "default")!.cardCount).toBe(3);
  });

  it("take their names and texts from the config", () => {
    const cfg: BoosterPacksConfig = {
      ...boosterPacksConfig,
      default: { ...boosterPacksConfig.default, name: "Classic", title: "OG", subtitle: "{board} IN POOL" },
    };
    const def = buildPackDefs(cards, cfg)[0];
    expect(def).toMatchObject({ name: "Classic", title: "OG", subtitle: "6 IN POOL" });
  });
});

describe("context packs, category 1 (enough cards on the board)", () => {
  const cards = [...boardCards("Zelda", 10), ...boardCards("Mario", 9, 10), ...todoCards("Zelda", 5), ...todoCards("Mario", 5, 5)];
  const noTodo: BoosterPacksConfig = { ...boosterPacksConfig, contextBoard: { ...boosterPacksConfig.contextBoard, includeTodo: false } };

  it("makes a pack for every group with at least 10 cards on the board, drawn from the group's board and TODO cards", () => {
    const defs = buildPackDefs(cards);
    const zelda = defs.find((d) => d.id === "context-board:Zelda")!;
    expect(zelda).toMatchObject({ kind: "contextBoard", name: "Zelda Booster Pack", context: "Zelda", boardCount: 10, todoCount: 5, imageName: "Zelda_booster_image" });
    expect(zelda.poolIds.filter((id) => id.startsWith("todo:"))).toHaveLength(5);
    expect(zelda.poolIds).toHaveLength(15);
    expect(defs.some((d) => d.context === "Mario" && d.kind === "contextBoard")).toBe(false);
  });

  it("only draws the group's own TODO cards", () => {
    const zelda = buildPackDefs(cards).find((d) => d.id === "context-board:Zelda")!;
    const byId = new Map(cards.map((c) => [c.id, c]));
    zelda.poolIds.forEach((id) => expect(byId.get(id)!.context).toBe("Zelda"));
  });

  it("counts only board cards for the threshold, TODO cards do not help a group get a pack of this category", () => {
    const defs = buildPackDefs([...boardCards("Mario", 9), ...todoCards("Mario", 6)]);
    expect(defs.some((d) => d.id === "context-board:Mario")).toBe(false);
  });

  it("draws from the board cards only when includeTodo is switched off", () => {
    const zelda = buildPackDefs(cards, noTodo).find((d) => d.id === "context-board:Zelda")!;
    expect(zelda).toMatchObject({ boardCount: 10, todoCount: 0 });
    expect(zelda.poolIds.some((id) => id.startsWith("todo:"))).toBe(false);
  });

  it("a group without TODO cards simply has none in its pack", () => {
    const zelda = buildPackDefs(boardCards("Zelda", 12)).find((d) => d.id === "context-board:Zelda")!;
    expect(zelda).toMatchObject({ boardCount: 12, todoCount: 0 });
  });

  it("uses the threshold from the config", () => {
    const cards = boardCards("Mario", 4);
    const cfg: BoosterPacksConfig = { ...boosterPacksConfig, contextBoard: { ...boosterPacksConfig.contextBoard, minCardsOnBoard: 4 } };
    expect(buildPackDefs(cards, cfg).some((d) => d.id === "context-board:Mario")).toBe(true);
    expect(buildPackDefs(cards).some((d) => d.id === "context-board:Mario")).toBe(false);
  });

  it("shows the highest tier card of the group on the pack", () => {
    const cards = boardCards("Zelda", 12);
    const best = [...cards].sort((a, b) => a.tier - b.tier)[0];
    const def = buildPackDefs(cards).find((d) => d.id === "context-board:Zelda")!;
    expect(def.artCardId).toBe(best.id);
    expect(def.useCardArt).toBe(true);
  });

  it("keeps showing a board card on the pack when the pack also has TODO cards", () => {
    const withTodo = [...boardCards("Zelda", 12), ...todoCards("Zelda", 4)];
    const best = [...withTodo.filter((c) => !c.isTodo)].sort((a, b) => a.tier - b.tier)[0];
    expect(buildPackDefs(withTodo).find((d) => d.id === "context-board:Zelda")!.artCardId).toBe(best.id);
  });

  it("can drop the card artwork", () => {
    const cfg: BoosterPacksConfig = { ...boosterPacksConfig, contextBoard: { ...boosterPacksConfig.contextBoard, useCardArt: false } };
    expect(buildPackDefs(boardCards("Zelda", 12), cfg).find((d) => d.id === "context-board:Zelda")!.artCardId).toBeNull();
  });
});

describe("context packs, category 2 (big groups that are partly on the board)", () => {
  it("makes a pack for a group with at least 10 cards of which at least one is on the board, drawn from all of them", () => {
    const cards = [...boardCards("Mario", 2), ...todoCards("Mario", 8)];
    const def = buildPackDefs(cards).find((d) => d.id === "context-all:Mario")!;
    expect(def).toMatchObject({ kind: "contextAll", name: "Mario Booster Pack", boardCount: 2, todoCount: 8 });
    expect(def.poolIds).toHaveLength(10);
  });

  it("needs at least one card on the board, and enough cards in total", () => {
    expect(buildPackDefs(todoCards("Mario", 12)).some((d) => d.context === "Mario")).toBe(false);
    expect(buildPackDefs([...boardCards("Mario", 1), ...todoCards("Mario", 8)]).some((d) => d.context === "Mario")).toBe(false);
    expect(buildPackDefs([...boardCards("Mario", 1), ...todoCards("Mario", 9)]).some((d) => d.context === "Mario")).toBe(true);
  });

  it("uses both thresholds from the config", () => {
    const cards = [...boardCards("Mario", 3), ...todoCards("Mario", 2)];
    const cfg: BoosterPacksConfig = { ...boosterPacksConfig, contextAll: { ...boosterPacksConfig.contextAll, minCards: 5, minCardsOnBoard: 3 } };
    expect(buildPackDefs(cards, cfg).some((d) => d.id === "context-all:Mario")).toBe(true);
    const strict: BoosterPacksConfig = { ...cfg, contextAll: { ...cfg.contextAll, minCardsOnBoard: 4 } };
    expect(buildPackDefs(cards, strict).some((d) => d.id === "context-all:Mario")).toBe(false);
  });

  it("does not repeat a group that already has a category 1 pack, unless asked to", () => {
    const cards = [...boardCards("Zelda", 12), ...todoCards("Zelda", 3)];
    const ids = (cfg?: BoosterPacksConfig) => buildPackDefs(cards, cfg).map((d) => d.id);
    expect(ids()).toContain("context-board:Zelda");
    expect(ids()).not.toContain("context-all:Zelda");
    const both: BoosterPacksConfig = { ...boosterPacksConfig, contextAll: { ...boosterPacksConfig.contextAll, skipGroupsOfBoardCategory: false } };
    expect(ids(both)).toEqual(expect.arrayContaining(["context-board:Zelda", "context-all:Zelda"]));
  });

  it("keeps a group in category 2 when category 1 is switched off", () => {
    const cards = [...boardCards("Zelda", 12), ...todoCards("Zelda", 3)];
    const cfg: BoosterPacksConfig = { ...boosterPacksConfig, contextBoard: { ...boosterPacksConfig.contextBoard, enabled: false } };
    expect(buildPackDefs(cards, cfg).map((d) => d.id)).toContain("context-all:Zelda");
  });

  it("shows the highest tier board card on the pack, never a TODO card", () => {
    const cards = [...boardCards("Mario", 2), ...todoCards("Mario", 8)];
    const best = [...cards.filter((c) => !c.isTodo)].sort((a, b) => a.tier - b.tier)[0];
    expect(buildPackDefs(cards).find((d) => d.id === "context-all:Mario")!.artCardId).toBe(best.id);
  });
});

describe("ring order and groups", () => {
  const cards = [
    ...boardCards("Zelda", 11),
    ...boardCards("Anime", 12, 11),
    ...boardCards("Pokemon", 3, 23),
    ...todoCards("Pokemon", 8),
    ...boardCards("Metroid", 2, 26),
    ...todoCards("Metroid", 9, 8),
    ...boardCards("", 3, 28),
    ...todoCards("", 20, 17),
  ];

  it("lists category 1 before category 2, each sorted A to Z by default", () => {
    const defs = buildPackDefs(cards);
    expect(defs.map((d) => d.id)).toEqual([
      "default",
      "random",
      "context-board:Anime",
      "context-board:Zelda",
      "context-all:Metroid",
      "context-all:Pokemon",
    ]);
  });

  it("can sort by the number of cards on the board instead", () => {
    const cfg: BoosterPacksConfig = { ...boosterPacksConfig, contextSort: { key: "onBoard", direction: "high" } };
    expect(buildPackDefs(cards, cfg).filter((d) => d.kind === "contextBoard").map((d) => d.context)).toEqual(["Anime", "Zelda"]);
    const low: BoosterPacksConfig = { ...cfg, contextSort: { key: "onBoard", direction: "low" } };
    expect(buildPackDefs(cards, low).filter((d) => d.kind === "contextBoard").map((d) => d.context)).toEqual(["Zelda", "Anime"]);
  });

  it("leaves cards without a context out, unless asked to", () => {
    expect(buildPackDefs(cards).some((d) => d.context === "No context")).toBe(false);
    const cfg: BoosterPacksConfig = { ...boosterPacksConfig, includeNoContext: true };
    const def = buildPackDefs(cards, cfg).find((d) => d.context === "No context")!;
    expect(def).toMatchObject({ kind: "contextAll", name: "No context Booster Pack", boardCount: 3, todoCount: 20 });
  });

  it("gives every pack a unique id", () => {
    const ids = buildPackDefs(cards, { ...boosterPacksConfig, includeNoContext: true, contextAll: { ...boosterPacksConfig.contextAll, skipGroupsOfBoardCategory: false } }).map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("uses the group name as written (case matters, like on the edit page)", () => {
    const mixed = [...boardCards("zelda", 10), ...boardCards("Zelda", 10, 10)];
    expect(buildPackDefs(mixed).filter((d) => d.kind === "contextBoard")).toHaveLength(2);
  });
});

describe("pack names, texts and images", () => {
  const cards = [...boardCards("Pokémon: Red/Blue", 12), ...todoCards("Pokémon: Red/Blue", 2)];
  const def = buildPackDefs(cards).find((d) => d.kind === "contextBoard")!;

  it("names a context pack after its group", () => {
    expect(def.name).toBe("Pokémon: Red/Blue Booster Pack");
    expect(def.title).toBe("POKÉMON: RED/BLUE");
    expect(def.subtitle).toBe("BOOSTER PACK · 5 CARDS");
  });

  it("looks for an image file named after the group, with characters a file name cannot hold replaced", () => {
    expect(def.imageName).toBe("Pokémon_ Red_Blue_booster_image");
    expect(packSkinRequest(def, "https://card.png").fileBase).toBe("/models/booster/images/Pok%C3%A9mon_%20Red_Blue_booster_image");
  });

  it("only offers the card artwork when it is switched on for the pack", () => {
    expect(packSkinRequest(def, "https://card.png").cardImageUrl).toBe("https://card.png");
    const random = buildPackDefs(cards).find((d) => d.id === "random")!;
    expect(packSkinRequest(random, "https://card.png").cardImageUrl).toBeNull();
    expect(packSkinRequest(random, null).fileBase).toBe("/models/booster/images/random_booster_image");
  });

  it("draws the logo only on packs whose config says so", () => {
    expect(def.overlay.logo).toBe(false);
    expect(buildPackDefs(cards).find((d) => d.id === "default")!.overlay.logo).toBe(boosterConfig.packOverlay.logo);
  });

  it("gives packs of one kind different colours when the accent is automatic", () => {
    const two = buildPackDefs([...boardCards("A", 10), ...boardCards("B", 10, 10)]).filter((d) => d.kind === "contextBoard");
    expect(two[0].accent).not.toBe(two[1].accent);
    expect(buildPackDefs(cards).find((d) => d.id === "default")!.accent).toBe("#d6f25d");
  });
});

describe("pickArtCard", () => {
  it("prefers the best card that has an image, and falls back to the best card", () => {
    const a = buildBoosterCardData("A (X)", 0, 0, SIZE, null); // tier 11, no image yet
    const b = buildBoosterCardData("B (X)", 5, 5, SIZE, "https://b.png"); // tier 1... lowest number is best
    const c = buildBoosterCardData("C (X)", 3, 3, SIZE, "https://c.png");
    const best = [a, b, c].sort((x, y) => x.tier - y.tier)[0];
    expect(pickArtCard([a, b, c])?.id).toBe(best.id);
    const noImage = [{ ...b, imageUrl: null }, c];
    expect(pickArtCard(noImage)?.id).toBe(c.id);
    expect(pickArtCard([{ ...b, imageUrl: null }, { ...c, imageUrl: null }])?.id).toBe(b.id);
    expect(pickArtCard([])).toBeNull();
  });
  it("ignores TODO cards", () => {
    expect(pickArtCard(todoCards("X", 3))).toBeNull();
  });
});

describe("describePack", () => {
  it("says where the cards come from", () => {
    const defs = buildPackDefs([...boardCards("A", 6), ...todoCards("A", 4), ...boardCards("Mario", 2, 6), ...todoCards("Mario", 8, 4)]);
    const text = (id: string) => describePack(defs.find((d) => d.id === id)!);
    expect(text("default").detail).toBe("8 board cards to pull from");
    expect(text("random").detail).toBe("8 board and 12 TODO cards (TODO = 0 pts)");
    expect(text("context-all:Mario")).toEqual({ kind: "Context · all cards", detail: "2 on the board, 8 TODO (0 pts)" });
  });

  it("tells a category 1 pack with TODO cards from one without", () => {
    const withTodo = buildPackDefs([...boardCards("Zelda", 10), ...todoCards("Zelda", 3)]).find((d) => d.id === "context-board:Zelda")!;
    expect(describePack(withTodo)).toEqual({ kind: "Context · board + TODO cards", detail: "10 on the board, 3 TODO (0 pts)" });
    const without = buildPackDefs(boardCards("Zelda", 10)).find((d) => d.id === "context-board:Zelda")!;
    expect(describePack(without)).toEqual({ kind: "Context · board cards", detail: "10 board cards from this context" });
  });
});

describe("drawPackCards", () => {
  const pool = [...boardCards("A", 12), ...todoCards("A", 6)];
  const seeded = (seed: number) => () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  it("draws the number of cards asked for, all different", () => {
    const drawn = drawPackCards(pool, 5, seeded(7));
    expect(drawn).toHaveLength(5);
    expect(new Set(drawn.map((c) => c.id)).size).toBe(5);
    drawn.forEach((c) => expect(pool).toContain(c));
  });

  it("lines the cards up from the lowest value to the highest, so the best card comes last", () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const tiers = drawPackCards(pool, 5, seeded(seed)).map((c) => c.tier);
      expect(tiers).toEqual([...tiers].sort((a, b) => b - a));
    }
  });

  it("puts TODO cards (the lowest value) first", () => {
    const drawn = drawPackCards(pool, 18, seeded(3));
    expect(drawn.slice(0, 6).every((c) => c.isTodo)).toBe(true);
    expect(drawn.slice(6).every((c) => !c.isTodo)).toBe(true);
  });

  it("gives the whole pool when it is smaller than a pack, and nothing for an empty pool", () => {
    expect(drawPackCards(pool.slice(0, 3), 5, seeded(1))).toHaveLength(3);
    expect(drawPackCards([], 5)).toEqual([]);
    expect(drawPackCards(pool, 0)).toEqual([]);
  });

  it("does not change the pool it draws from, and is random", () => {
    const before = pool.map((c) => c.id);
    const a = drawPackCards(pool, 5, seeded(11)).map((c) => c.id);
    const b = drawPackCards(pool, 5, seeded(12)).map((c) => c.id);
    expect(pool.map((c) => c.id)).toEqual(before);
    expect(a).not.toEqual(b);
  });
});

/** A small, repeatable random number generator for the draw tests. */
function lcg(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

describe("drawRareCards", () => {
  const rare: BoosterRareDrawConfig = { repeatShare: 0.5, maxCopies: 2, rarestOdds: 0.1 };
  const MAX_TIER = 11;
  const card = (id: string, tier: number) => ({ id, tier, maxTier: MAX_TIER });
  // one card per tier: T1 (the best) to T11, and T12 (below the lowest board tier, like a TODO card)
  const ladder = Array.from({ length: 12 }, (_, i) => card(`t${i + 1}`, i + 1));
  const copiesOf = (drawn: { id: string }[]) => {
    const counts = new Map<string, number>();
    drawn.forEach((c) => counts.set(c.id, (counts.get(c.id) ?? 0) + 1));
    return counts;
  };

  it("draws the number of cards asked for", () => {
    for (let seed = 1; seed <= 30; seed += 1) expect(drawRareCards(ladder, 5, rare, lcg(seed))).toHaveLength(5);
  });

  it("never gives a card of the better half of the tiers twice, but lets the lower half repeat", () => {
    let repeated = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const counts = copiesOf(drawRareCards(ladder, 5, rare, lcg(seed)));
      counts.forEach((n, id) => {
        const tier = Number(id.slice(1));
        if (tier <= 6) expect(n).toBe(1);
        expect(n).toBeLessThanOrEqual(2);
        if (n === 2) repeated += 1;
      });
    }
    expect(repeated).toBeGreaterThan(20);
  });

  it("repeats a card at most maxCopies times", () => {
    const commons = [card("a", 10), card("b", 11)];
    const cfg: BoosterRareDrawConfig = { ...rare, maxCopies: 3 };
    for (let seed = 1; seed <= 100; seed += 1) {
      const drawn = drawRareCards(commons, 5, cfg, lcg(seed));
      expect(drawn).toHaveLength(5);
      copiesOf(drawn).forEach((n) => expect(n).toBeLessThanOrEqual(3));
    }
  });

  it("gives fewer cards when every card is used up", () => {
    expect(drawRareCards([card("common", 11)], 5, rare, lcg(1))).toHaveLength(2);
    expect(drawRareCards([card("best", 1)], 5, rare, lcg(1))).toHaveLength(1);
  });

  it("makes the better tiers less likely, by rarestOdds", () => {
    const pair = [card("best", 1), card("common", 11)];
    let best = 0;
    const runs = 5000;
    const random = lcg(42);
    for (let i = 0; i < runs; i += 1) if (drawRareCards(pair, 1, rare, random)[0].id === "best") best += 1;
    // 0.1 / (0.1 + 1) = 9%
    expect(best / runs).toBeGreaterThan(0.06);
    expect(best / runs).toBeLessThan(0.125);
  });

  it("changes smoothly between the tiers", () => {
    const three = [card("t1", 1), card("t6", 6), card("t11", 11)];
    const hits: Record<string, number> = { t1: 0, t6: 0, t11: 0 };
    const random = lcg(7);
    for (let i = 0; i < 6000; i += 1) hits[drawRareCards(three, 1, rare, random)[0].id] += 1;
    expect(hits.t1).toBeLessThan(hits.t6);
    expect(hits.t6).toBeLessThan(hits.t11);
  });

  it("treats the TODO tier like the lowest board tier", () => {
    const pair = [card("lowest", 11), card("todo", 12)];
    let todo = 0;
    const runs = 4000;
    const random = lcg(5);
    for (let i = 0; i < runs; i += 1) if (drawRareCards(pair, 1, rare, random)[0].id === "todo") todo += 1;
    expect(todo / runs).toBeGreaterThan(0.46);
    expect(todo / runs).toBeLessThan(0.54);
  });

  it("makes every card equally likely when rarestOdds is 1", () => {
    const pair = [card("best", 1), card("common", 11)];
    const flat: BoosterRareDrawConfig = { ...rare, rarestOdds: 1 };
    let best = 0;
    const runs = 4000;
    const random = lcg(9);
    for (let i = 0; i < runs; i += 1) if (drawRareCards(pair, 1, flat, random)[0].id === "best") best += 1;
    expect(best / runs).toBeGreaterThan(0.46);
    expect(best / runs).toBeLessThan(0.54);
  });

  it("repeatShare 0 repeats nothing, repeatShare 1 lets every tier repeat", () => {
    const best = [card("a", 1), card("b", 2)];
    expect(drawRareCards(best, 4, { ...rare, repeatShare: 0 }, lcg(3))).toHaveLength(2);
    const drawn = drawRareCards(best, 4, { ...rare, repeatShare: 1 }, lcg(3));
    expect(drawn).toHaveLength(4);
    copiesOf(drawn).forEach((n) => expect(n).toBe(2));
  });

  it("lines the cards up from the lowest value to the highest, with copies side by side", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const drawn = drawRareCards(ladder, 5, rare, lcg(seed));
      const tiers = drawn.map((c) => c.tier);
      expect(tiers).toEqual([...tiers].sort((a, b) => b - a));
      const ids = drawn.map((c) => c.id);
      ids.forEach((id, i) => {
        const last = ids.lastIndexOf(id);
        for (let k = i; k <= last; k += 1) expect(ids[k]).toBe(id);
      });
    }
  });

  it("does not change the pool, and copes with nothing to draw", () => {
    const before = ladder.map((c) => c.id);
    drawRareCards(ladder, 5, rare, lcg(2));
    expect(ladder.map((c) => c.id)).toEqual(before);
    expect(drawRareCards([], 5, rare)).toEqual([]);
    expect(drawRareCards(ladder, 0, rare)).toEqual([]);
  });

  it("copes with settings that make no sense", () => {
    const odd: BoosterRareDrawConfig = { repeatShare: Number.NaN, maxCopies: 0, rarestOdds: 0 };
    const drawn = drawRareCards(ladder, 5, odd, lcg(4));
    expect(drawn).toHaveLength(5);
    expect(new Set(drawn.map((c) => c.id)).size).toBe(5);
  });

  it("has a single tier board covered: every card is as likely and nothing repeats", () => {
    const flat = [{ id: "x", tier: 1, maxTier: 1 }, { id: "y", tier: 1, maxTier: 1 }, { id: "z", tier: 2, maxTier: 1 }];
    const drawn = drawRareCards(flat, 3, rare, lcg(8));
    expect(new Set(drawn.map((c) => c.id)).size).toBe(3);
  });
});

describe("drawCards and the draw mode of a pack", () => {
  const board = [...boardCards("Zelda", 12), ...todoCards("Zelda", 6)];

  it("uses the random draw for a random pack (all cards different) and the rare draw for a rare pack", () => {
    const commons = [buildTodoCardData("A (X)", 0, SIZE, null), buildTodoCardData("B (X)", 1, SIZE, null)];
    for (let seed = 1; seed <= 40; seed += 1) {
      const random = drawCards({ draw: "random", cardCount: 2 }, commons, lcg(seed));
      expect(new Set(random.map((c) => c.id)).size).toBe(2);
    }
    const rare = drawCards({ draw: "rare", cardCount: 4 }, commons, lcg(1), { repeatShare: 0.5, maxCopies: 2, rarestOdds: 0.1 });
    expect(rare).toHaveLength(4);
    expect(new Set(rare.map((c) => c.id)).size).toBe(2);
  });

  it("is rare for the context packs by default, and the default and random packs always draw at random", () => {
    const defs = buildPackDefs(board);
    expect(defs.map((d) => [d.id, d.draw])).toEqual([
      ["default", "random"],
      ["random", "random"],
      ["context-board:Zelda", "rare"],
    ]);
    const small = buildPackDefs([...boardCards("Mario", 2), ...todoCards("Mario", 8)]);
    expect(small.find((d) => d.id === "context-all:Mario")!.draw).toBe("rare");
  });

  it("follows the draw setting of each context category", () => {
    const cfg: BoosterPacksConfig = {
      ...boosterPacksConfig,
      contextBoard: { ...boosterPacksConfig.contextBoard, draw: "random" },
      contextAll: { ...boosterPacksConfig.contextAll, draw: "rare" },
    };
    const defs = buildPackDefs([...board, ...boardCards("Mario", 2, 20), ...todoCards("Mario", 8, 10)], cfg);
    expect(defs.find((d) => d.id === "context-board:Zelda")!.draw).toBe("random");
    expect(defs.find((d) => d.id === "context-all:Mario")!.draw).toBe("rare");
  });

  it("draws cards of the pack's own pool, with the TODO cards of the group included for rare packs too", () => {
    const def = buildPackDefs(board).find((d) => d.id === "context-board:Zelda")!;
    const pool = board.filter((c) => def.poolIds.includes(c.id));
    let todo = 0;
    for (let seed = 1; seed <= 100; seed += 1) {
      const drawn = drawCards(def, pool, lcg(seed));
      expect(drawn).toHaveLength(5);
      drawn.forEach((c) => expect(pool).toContain(c));
      todo += drawn.filter((c) => c.isTodo).length;
    }
    expect(todo).toBeGreaterThan(0);
  });
});
