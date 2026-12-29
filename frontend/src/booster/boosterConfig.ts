export type BoosterModelConfig = {
  /** Path relative to frontend/public/ */
  packModelUrl: string;
  /** Optional custom 3D card mesh; leave null to use the procedural rounded TCG card mesh */
  cardModelUrl: string | null;
  /** Scale multiplier applied after normalizing the booster pack bounding box */
  packScale: number;
  /** Initial Euler rotation [x, y, z] in radians to face the camera */
  packRotation: [number, number, number];
  /** Name of the GLB material that is the pack's inner window; only this surface gets the custom image */
  packWindowMaterial: string;
  /** What is drawn over a pack image (the generated wrapper already has these built in); each pack kind can override it in boosterPacksConfig.ts */
  packOverlay: BoosterPackOverlayConfig;
  /** Number of cards drawn per booster pack */
  cardsPerPack: number;
  /** Holographic shine over the card artwork on rare cards */
  holo: BoosterHoloConfig;
  /** How the pack opens: where the top tears off and how the cards stack up afterwards */
  opening: BoosterOpeningConfig;
  /** The reveal animation of the final (highest tier) card */
  reveal: BoosterRevealConfig;
  /** Tier coloured glow around the face-down final card */
  finalGlow: BoosterFinalGlowConfig;
  /** Sound effects (your own files in public/sounds/custom override the generated defaults) */
  sound: BoosterSoundConfig;
};

export type BoosterSoundConfig = {
  enabled: boolean;
  /** Master volume (0-1) */
  volume: number;
  /** Your own files: <customFolder>/<name>.<ext>. Git-ignored, tried first. */
  customFolder: string;
  /** The generated fallbacks: <fallbackFolder>/<name>.wav. Committed. */
  fallbackFolder: string;
  /** File extensions tried in the custom folder, in order */
  extensions: string[];
  /** Per-sound volume multipliers (default 1), e.g. { reveal_boom: 0.6 } */
  gains: Record<string, number>;
};

export type BoosterOpeningConfig = {
  /** Where the top of the pack tears off, as a fraction of the pack height measured from the bottom (0-1) */
  tearHeight: number;
  /** How jagged the torn edge is (0 = straight cut), in fractions of the pack height */
  tearJaggedness: number;
  /** How far the not-yet-viewed cards peek out behind the front card, in world units (0 = a single card, no edges) */
  stackPeek: number;
};

export type BoosterRevealConfig = {
  enabled: boolean;
  /**
   * Cards with tier <= this value start face-down and get their own glow and reveal (tier 1 is the rarest, so 10 means
   * T1-T10, the same cards the holo foil goes on by default). A pack without such a card has no special reveals; a pack
   * with several reveals each of them separately. 0 switches the special reveals off.
   */
  maxTier: number;
  /** Intensity of the reveal for the lowest possible tier (0-1); tier 1 is always 1 */
  minIntensity: number;
  /** Above 1 keeps the big effects for the rarest tiers; 1 scales linearly with the tier */
  curve: number;
  /** Shake the camera on the burst (scaled by intensity) */
  cameraShake: boolean;
  /** Multiplies every duration of the reveal (2 = twice as fast) */
  speed: number;
};

export type BoosterFinalGlowConfig = {
  enabled: boolean;
  /** Glow strength (0-1) the face-down card has in the line-up while the mouse is not over it */
  idleGlow: number;
  /** Small embers drifting up around the glowing card */
  embers: boolean;
};

export type BoosterPackOverlayConfig = {
  /** Small diamond "K" icon in the middle of the window */
  logo: boolean;
  /** Title text ("KEYPIX", or the context name on a context pack) */
  title: boolean;
  /** "BOOSTER PACK · 5 CARDS" subtitle */
  subtitle: boolean;
  /** Soft dark shadow behind the overlay so it stays readable on bright images */
  shadow: boolean;
};

export type BoosterHoloConfig = {
  enabled: boolean;
  /** Cards with tier <= this value get the holo effect (tier 1 is the rarest, so 10 means T1-T10) */
  maxTier: number;
  /** Overall strength of the rainbow sheen (0-1) */
  intensity: number;
  /** Strength of the glitter sparkles (0-1) */
  sparkle: number;
  /** Strength of the moving white glare band (0-1) */
  glare: number;
};

export const boosterConfig: BoosterModelConfig = {
  packModelUrl: "/models/booster/booster_pack.glb",
  cardModelUrl: null,
  packWindowMaterial: "Material.003",
  packOverlay: { logo: true, title: true, subtitle: true, shadow: true },
  packScale: 1.0,
  packRotation: [0, 0, 0],
  cardsPerPack: 5,
  holo: { enabled: true, maxTier: 10, intensity: 0.26, sparkle: 0.6, glare: 0.28 },
  opening: { tearHeight: 0.91, tearJaggedness: 0.012, stackPeek: 0.04 },
  reveal: { enabled: true, maxTier: 10, minIntensity: 0.25, curve: 2.2, cameraShake: true, speed: 1 },
  finalGlow: { enabled: true, idleGlow: 0, embers: true },
  sound: {
    enabled: true,
    volume: 0.7,
    customFolder: "/sounds/custom",
    fallbackFolder: "/sounds/default",
    extensions: ["wav", "mp3", "ogg"],
    gains: {},
  },
};

/**
 * Matches the website's tier color gradient from low tier (blue) to high tier (gold/yellow):
 * rgb(38, 68, 217) -> rgb(38, 202, 217) -> rgb(38, 217, 98) -> rgb(113, 217, 38) -> rgb(217, 187, 38)
 */
const TIER_GRADIENT_STOPS: Array<[number, [number, number, number]]> = [
  [0.0, [38, 68, 217]],
  [0.25, [38, 202, 217]],
  [0.5, [38, 217, 98]],
  [0.75, [113, 217, 38]],
  [1.0, [217, 187, 38]],
];

/**
 * Samples the tier gradient. `t` runs from 0 (lowest tier, blue) to 1 (tier 1, gold); returns 0-255 channels.
 */
export function gradientRgbAt(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < TIER_GRADIENT_STOPS.length - 1; i += 1) {
    const [t0, c0] = TIER_GRADIENT_STOPS[i];
    const [t1, c1] = TIER_GRADIENT_STOPS[i + 1];
    if (clamped >= t0 && clamped <= t1) {
      const localT = (clamped - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * localT),
        Math.round(c0[1] + (c1[1] - c0[1]) * localT),
        Math.round(c0[2] + (c1[2] - c0[2]) * localT),
      ];
    }
  }
  return [217, 187, 38];
}

/**
 * Returns an `rgb(r, g, b)` color string for a given tier (1 = highest tier, maxTier = lowest tier).
 */
export function tierGradientColor(tier: number, maxTier = 39): string {
  const clamped = Math.max(1, Math.min(maxTier, tier));
  // Normalize so low tier (maxTier) = 0.0 (blue) and high tier (1) = 1.0 (yellow)
  const t = maxTier <= 1 ? 1 : (maxTier - clamped) / (maxTier - 1);
  const [r, g, b] = gradientRgbAt(t);
  return `rgb(${r}, ${g}, ${b})`;
}

export type BoosterCardData = {
  id: string;
  fullName: string;
  name: string;
  context: string;
  tier: number;
  maxTier: number;
  points: number;
  tierColor: string;
  imageUrl: string | null;
  /** A TODO card: it is not on the board, so it has no tier of its own and is worth 0 points */
  isTodo: boolean;
};

/** Colour of TODO cards (they are not on the tier gradient) */
export const TODO_TIER_COLOR = "rgb(138, 146, 134)";

/** "T12" for a board card, "TODO" for a card that is not on the board */
export function tierLabel(card: Pick<BoosterCardData, "tier" | "isTodo">): string {
  return card.isTodo ? "TODO" : `T${card.tier}`;
}

export function parseCardParts(fullName: string): { name: string; context: string } {
  const match = fullName.match(/^(.+?)\s*\(([^()]*)\)\s*$/);
  if (match) {
    return { name: match[1].trim(), context: match[2].trim() };
  }
  return { name: fullName.trim(), context: "" };
}

export function buildBoosterCardData(
  fullName: string,
  row: number,
  col: number,
  boardSize: number,
  imageUrl: string | null,
): BoosterCardData {
  const maxTier = (boardSize - 1) * 2 + 1;
  const rawTier = (boardSize - 1) * 2 - (row + col) + 1;
  const tier = Math.max(1, Math.min(maxTier, rawTier));
  const points = maxTier + 1 - tier;
  const { name, context } = parseCardParts(fullName);
  return {
    id: `${row}:${col}:${fullName}`,
    fullName,
    name,
    context,
    tier,
    maxTier,
    points,
    tierColor: tierGradientColor(tier, maxTier),
    imageUrl,
    isTodo: false,
  };
}

/**
 * A card from the TODO list. It is not on the board, so it has no points and counts as one step below the lowest board
 * tier (tier = maxTier + 1, which is exactly what makes the points formula give 0).
 */
export function buildTodoCardData(
  fullName: string,
  index: number,
  boardSize: number,
  imageUrl: string | null,
): BoosterCardData {
  const maxTier = (boardSize - 1) * 2 + 1;
  const { name, context } = parseCardParts(fullName);
  return {
    id: `todo:${index}:${fullName}`,
    fullName,
    name,
    context,
    tier: maxTier + 1,
    maxTier,
    points: 0,
    tierColor: TODO_TIER_COLOR,
    imageUrl,
    isTodo: true,
  };
}
