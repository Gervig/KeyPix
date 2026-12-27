import { describe, expect, it } from "vitest";
import { boosterConfig, buildBoosterCardData, buildTodoCardData, tierLabel, type BoosterCardData } from "./boosterConfig";
import {
  accentForContext,
  buildPackDefs,
  describePack,
  drawPackCards,
  fillTemplate,
  initialPackIndex,
  normalizeHex,
  packSkinRequest,
  pickArtCard,
  safeFileName,
  stepIndex,
} from "./boosterPacks";
import { boosterPacksConfig, type BoosterPacksConfig } from "./boosterPacksConfig";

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
  it("makes a pack for every group with at least 10 cards on the board, drawn from the board cards only", () => {
    const cards = [...boardCards("Zelda", 10), ...boardCards("Mario", 9, 10), ...todoCards("Zelda", 5), ...todoCards("Mario", 5, 5)];
    const defs = buildPackDefs(cards);
    const zelda = defs.find((d) => d.id === "context-board:Zelda")!;
    expect(zelda).toMatchObject({ kind: "contextBoard", name: "Zelda Booster Pack", context: "Zelda", boardCount: 10, todoCount: 0, imageName: "Zelda_booster_image" });
    expect(zelda.poolIds.some((id) => id.startsWith("todo:"))).toBe(false);
    expect(defs.some((d) => d.context === "Mario" && d.kind === "contextBoard")).toBe(false);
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
