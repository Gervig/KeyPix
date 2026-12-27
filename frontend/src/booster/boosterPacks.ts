import { compareContexts } from "../contextSort";
import { cardContextOf } from "../contextRename";
import { boosterConfig, type BoosterCardData, type BoosterPackOverlayConfig } from "./boosterConfig";
import { boosterPacksConfig, type BoosterPackKind, type BoosterPackKindConfig, type BoosterPacksConfig } from "./boosterPacksConfig";

/** What a context group without a context is called (the same name as on the edit page) */
export const NO_CONTEXT = "No context";

export type BoosterPackDef = {
  /** Stable between visits ("default", "random", "context-board:Zelda", ...), also what "last opened pack" remembers */
  id: string;
  kind: BoosterPackKind;
  /** Name shown in the pack selection */
  name: string;
  /** The context group of a context pack */
  context: string | null;
  /** Ids of the cards this pack can pull */
  poolIds: string[];
  boardCount: number;
  todoCount: number;
  /** Cards in one pack: `cardsPerPack`, or fewer when the pool is smaller */
  cardCount: number;
  /** Highest tier card of the pool: its artwork is the pack image when there is no image file of your own */
  artCardId: string | null;
  useCardArt: boolean;
  /** File name (no extension) of your own image for this pack, in the images folder */
  imageName: string;
  title: string;
  subtitle: string;
  /** "#rrggbb" accent of the generated wrapper */
  accent: string;
  overlay: BoosterPackOverlayConfig;
};

/** What the pack texture is made of: the order is your own image file, then the card artwork, then the generated wrapper. */
export type PackSkinRequest = {
  /** Folder-relative URL of your own image without extension, or null */
  fileBase: string | null;
  cardImageUrl: string | null;
  title: string;
  subtitle: string;
  accent: string;
  overlay: BoosterPackOverlayConfig;
};

/** Replaces {placeholders}; unknown ones stay as they are. */
export function fillTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}

/** Makes a name usable as a file name on Windows, macOS and Linux. */
export function safeFileName(text: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "").trim();
  return cleaned || "_";
}

/** "#rrggbb", or the default lime when the text is not a hex colour. */
export function normalizeHex(color: string, fallback = "#d6f25d"): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return fallback;
  const hex = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return `#${hex.toLowerCase()}`;
}

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** A colour for a context pack that always comes out the same for the same name. */
export function accentForContext(context: string): string {
  let hash = 2166136261;
  for (let i = 0; i < context.length; i += 1) {
    hash ^= context.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hue = (hash >>> 0) % 360;
  return hslToHex(hue, 0.72, 0.62);
}

/** The pool's highest tier card (tier 1 is the best) that has artwork; if none has any yet, simply the highest tier card. */
export function pickArtCard(cards: readonly BoosterCardData[]): BoosterCardData | null {
  let best: BoosterCardData | null = null;
  let bestWithImage: BoosterCardData | null = null;
  for (const card of cards) {
    if (card.isTodo) continue;
    if (!best || card.tier < best.tier) best = card;
    if (card.imageUrl && (!bestWithImage || card.tier < bestWithImage.tier)) bestWithImage = card;
  }
  return bestWithImage ?? best;
}

type ContextGroup = { name: string; cards: BoosterCardData[]; onBoard: number; total: number };

function groupByContext(cards: readonly BoosterCardData[], includeNoContext: boolean): ContextGroup[] {
  const groups = new Map<string, ContextGroup>();
  for (const card of cards) {
    const context = cardContextOf(card.fullName) || NO_CONTEXT;
    if (context === NO_CONTEXT && !includeNoContext) continue;
    let group = groups.get(context);
    if (!group) {
      group = { name: context, cards: [], onBoard: 0, total: 0 };
      groups.set(context, group);
    }
    group.cards.push(card);
    group.total += 1;
    if (!card.isTodo) group.onBoard += 1;
  }
  return [...groups.values()];
}

/**
 * Every pack the selection offers, in the order of the ring: the default pack, the random pack, the context packs that
 * have enough cards on the board, and finally the context packs that are big overall but only partly on the board.
 * `cards` holds the board cards and the TODO cards.
 */
export function buildPackDefs(
  cards: readonly BoosterCardData[],
  cfg: BoosterPacksConfig = boosterPacksConfig,
  cardsPerPack: number = boosterConfig.cardsPerPack,
): BoosterPackDef[] {
  const defs: BoosterPackDef[] = [];

  const make = (
    id: string,
    kind: BoosterPackKind,
    kc: BoosterPackKindConfig,
    pool: readonly BoosterCardData[],
    context: string | null,
    useCardArt: boolean,
  ): void => {
    if (pool.length === 0) return;
    const boardCount = pool.filter((c) => !c.isTodo).length;
    const cardCount = Math.max(1, Math.min(cardsPerPack, pool.length));
    const vars: Record<string, string | number> = {
      context: context ?? "",
      CONTEXT: (context ?? "").toUpperCase(),
      cards: cardCount,
      board: boardCount,
      todo: pool.length - boardCount,
      pool: pool.length,
    };
    const accentIsAuto = kc.accent.trim().toLowerCase() === "auto";
    defs.push({
      id,
      kind,
      name: fillTemplate(kc.name, vars),
      context,
      poolIds: pool.map((c) => c.id),
      boardCount,
      todoCount: pool.length - boardCount,
      cardCount,
      artCardId: useCardArt ? pickArtCard(pool)?.id ?? null : null,
      useCardArt,
      imageName: safeFileName(fillTemplate(kc.imageName, vars)),
      title: fillTemplate(kc.title, vars),
      subtitle: fillTemplate(kc.subtitle, vars),
      accent: accentIsAuto ? accentForContext(context ?? kind) : normalizeHex(kc.accent),
      overlay: { ...boosterConfig.packOverlay, ...kc.overlay },
    });
  };

  const board = cards.filter((c) => !c.isTodo);
  if (cfg.default.enabled) make("default", "default", cfg.default, board, null, false);
  // Without any TODO cards the random pack would be a copy of the default pack, so it is left out
  if (cfg.random.enabled && cards.some((c) => c.isTodo)) make("random", "random", cfg.random, cards, null, false);

  const sorted = (groups: ContextGroup[]) =>
    [...groups].sort((a, b) => compareContexts(a, b, cfg.contextSort.key, cfg.contextSort.direction));
  const groups = groupByContext(cards, cfg.includeNoContext);

  const boardGroups = cfg.contextBoard.enabled ? groups.filter((g) => g.onBoard >= cfg.contextBoard.minCardsOnBoard) : [];
  for (const g of sorted(boardGroups)) {
    make(`context-board:${g.name}`, "contextBoard", cfg.contextBoard, g.cards.filter((c) => !c.isTodo), g.name, cfg.contextBoard.useCardArt);
  }

  if (cfg.contextAll.enabled) {
    const inFirstCategory = new Set(boardGroups.map((g) => g.name));
    const allGroups = groups.filter(
      (g) =>
        g.total >= cfg.contextAll.minCards &&
        g.onBoard >= cfg.contextAll.minCardsOnBoard &&
        !(cfg.contextAll.skipGroupsOfBoardCategory && inFirstCategory.has(g.name)),
    );
    for (const g of sorted(allGroups)) {
      make(`context-all:${g.name}`, "contextAll", cfg.contextAll, g.cards, g.name, cfg.contextAll.useCardArt);
    }
  }

  return defs;
}

/**
 * Draws the cards of one pack: `count` different cards of the pool, picked at random, and lined up from the lowest value to
 * the highest (the pack is opened with the best card last). TODO cards have the highest tier number, so they come first.
 */
export function drawPackCards<T extends { tier: number }>(pool: readonly T[], count: number, random: () => number = Math.random): T[] {
  if (pool.length === 0 || count <= 0) return [];
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.min(count, copy.length)).sort((a, b) => b.tier - a.tier);
}

/** What the pack art is made of, for a pack: `cardImageUrl` is the artwork of `def.artCardId` (if it has any yet). */
export function packSkinRequest(
  def: BoosterPackDef,
  cardImageUrl: string | null,
  cfg: Pick<BoosterPacksConfig, "imageFolder"> = boosterPacksConfig,
): PackSkinRequest {
  return {
    fileBase: `${cfg.imageFolder.replace(/\/+$/, "")}/${encodeURIComponent(def.imageName)}`,
    cardImageUrl: def.useCardArt ? cardImageUrl : null,
    title: def.title,
    subtitle: def.subtitle,
    accent: def.accent,
    overlay: def.overlay,
  };
}

/** Two short lines for the pack selection. */
export function describePack(def: BoosterPackDef): { kind: string; detail: string } {
  const cards = (n: number, what: string) => `${n} ${what} card${n === 1 ? "" : "s"}`;
  switch (def.kind) {
    case "default":
      return { kind: "Board cards", detail: `${cards(def.boardCount, "board")} to pull from` };
    case "random":
      return { kind: "Board + TODO cards", detail: `${def.boardCount} board and ${def.todoCount} TODO cards (TODO = 0 pts)` };
    case "contextBoard":
      return { kind: "Context · board cards", detail: `${cards(def.boardCount, "board")} from this context` };
    case "contextAll":
      return { kind: "Context · all cards", detail: `${def.boardCount} on the board, ${def.todoCount} TODO (0 pts)` };
  }
}

/** Steps through the ring and wraps around at both ends. */
export function stepIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}

/** Where the selection starts: the pack that was opened last, if it still exists, otherwise the first one. */
export function initialPackIndex(defs: readonly BoosterPackDef[], savedId: string | null): number {
  if (!savedId) return 0;
  const i = defs.findIndex((d) => d.id === savedId);
  return i >= 0 ? i : 0;
}
