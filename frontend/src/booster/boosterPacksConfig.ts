import type { ContextSortDirection, ContextSortKey } from "../contextSort";
import type { BoosterPackOverlayConfig } from "./boosterConfig";

/**
 * The booster packs you can pick in the simulator: names, which cards go into each pack, and the pack artwork.
 *
 * Text settings (name, imageName, title, subtitle) can use these placeholders:
 *   {context}  the context group's name, e.g. "Zelda" ({CONTEXT} = upper case)
 *   {cards}    how many cards one pack holds
 *   {board}    cards in the pack's pool that are on the board
 *   {todo}     TODO cards in the pack's pool (they are worth 0 points)
 *   {pool}     all cards in the pack's pool
 */
export type BoosterPackKind = "default" | "random" | "contextBoard" | "contextAll";

export type BoosterPackKindConfig = {
  /** Turn this kind of pack off to hide it from the selection */
  enabled: boolean;
  /** Name shown in the pack selection */
  name: string;
  /**
   * Your own pack artwork: a file with this name (no extension; png, jpg, jpeg, webp or gif) in `imageFolder`.
   * Characters that file names cannot hold (\ / : * ? " < > |) become "_".
   */
  imageName: string;
  /** Big text on the generated wrapper, and on top of a pack image (when the overlay's title is on) */
  title: string;
  /** Smaller text under the title */
  subtitle: string;
  /** Colour of the generated wrapper as "#rrggbb", or "auto" to pick one from the context name (context packs) */
  accent: string;
  /** Overrides of `boosterConfig.packOverlay` (logo / title / subtitle / shadow drawn over a pack image) for this kind */
  overlay: Partial<BoosterPackOverlayConfig>;
};

export type BoosterContextPackConfig = BoosterPackKindConfig & {
  /** With no image file of your own, the pack shows the artwork of the highest tier card of the group */
  useCardArt: boolean;
  /** The group needs at least this many cards on the board */
  minCardsOnBoard: number;
};

export type BoosterPackRingConfig = {
  /** Distance between neighbouring packs along the ring (a pack is about 1.8 wide) */
  spacing: number;
  /**
   * How many packs fit around the circle. With fewer packs than this the circle is shared out evenly between them; with
   * more, the packs at the very back are hidden and show up again when the ring turns them round to the side.
   */
  slots: number;
  /** The ring never gets smaller than this (matters when there are only a few packs) */
  minRadius: number;
  /** How much higher the packs at the back sit, per unit of depth, so they show above the front ones */
  rise: number;
  /** How far (radians) the packs at the sides turn towards the middle */
  sideTurn: number;
  /** Brightness (0-1) of the pack at the very back; 1 = no dimming */
  backDim: number;
  /** The pack in front is shown this much bigger than the others (1 = same size) */
  focusScale: number;
  /** How quickly the ring turns (higher = faster) */
  turnSpeed: number;
  /** The camera looks at the ring from a little above; the picked pack is then shown from the normal view */
  view: {
    /** Camera height above the front pack's middle */
    height: number;
    /** Extra distance of the camera compared with the normal view */
    distance: number;
    /** The height the camera looks at */
    lookAtY: number;
    /** The depth the camera looks at (negative = further back, towards the middle of the ring) */
    lookAtZ: number;
  };
};

export type BoosterPacksConfig = {
  /** Folder (relative to frontend/public) with your own pack images; it is git-ignored */
  imageFolder: string;
  /** All cards on the board (the pack the simulator always had) */
  default: BoosterPackKindConfig;
  /** Cards from the board and from the TODO list; TODO cards are worth 0 points */
  random: BoosterPackKindConfig;
  /** Category 1: a pack for every context group with enough cards on the board, drawn from those board cards */
  contextBoard: BoosterContextPackConfig;
  /**
   * Category 2: a pack for every context group with enough cards in total and at least some of them on the board,
   * drawn from all the group's cards (board and TODO).
   */
  contextAll: BoosterContextPackConfig & {
    /** The group needs at least this many cards, on the board or not */
    minCards: number;
    /** A group that already has a category 1 pack does not get a second pack with the same name */
    skipGroupsOfBoardCategory: boolean;
  };
  /** Also make packs for the cards that have no context (named "No context") */
  includeNoContext: boolean;
  /** Order of the context packs inside their category (the same sorts as the context list on the edit page) */
  contextSort: { key: ContextSortKey; direction: ContextSortDirection };
  /** Start opening the pack right after it is picked, instead of showing it sealed first */
  ripOnSelect: boolean;
  /** Return to the last opened pack when coming back to the selection (also after leaving the simulator) */
  rememberLastPack: boolean;
  /** The ring of packs in the selection */
  ring: BoosterPackRingConfig;
};

export const boosterPacksConfig: BoosterPacksConfig = {
  imageFolder: "/models/booster/images",
  default: {
    enabled: true,
    name: "Default Booster Pack",
    imageName: "booster_image",
    title: "KEYPIX",
    subtitle: "BOOSTER PACK · {cards} CARDS",
    accent: "#d6f25d",
    overlay: {},
  },
  random: {
    enabled: true,
    name: "Random Booster Pack",
    imageName: "random_booster_image",
    title: "KEYPIX",
    subtitle: "RANDOM PACK · {cards} CARDS",
    accent: "#ff6fb1",
    overlay: {},
  },
  contextBoard: {
    enabled: true,
    name: "{context} Booster Pack",
    imageName: "{context}_booster_image",
    title: "{CONTEXT}",
    subtitle: "BOOSTER PACK · {cards} CARDS",
    accent: "auto",
    overlay: { logo: false },
    useCardArt: true,
    minCardsOnBoard: 10,
  },
  contextAll: {
    enabled: true,
    name: "{context} Booster Pack",
    imageName: "{context}_booster_image",
    title: "{CONTEXT}",
    subtitle: "BOOSTER PACK · {cards} CARDS",
    accent: "auto",
    overlay: { logo: false },
    useCardArt: true,
    minCards: 10,
    minCardsOnBoard: 1,
    skipGroupsOfBoardCategory: true,
  },
  includeNoContext: false,
  contextSort: { key: "alphabetical", direction: "high" },
  ripOnSelect: false,
  rememberLastPack: true,
  ring: {
    spacing: 3.3,
    slots: 10,
    minRadius: 4.0,
    rise: 0.34,
    sideTurn: 0.8,
    backDim: 0.4,
    focusScale: 1.12,
    turnSpeed: 7,
    view: { height: 1.0, distance: 2.4, lookAtY: 0.4, lookAtZ: -1.5 },
  },
};
