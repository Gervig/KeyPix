import * as THREE from "three";
import { gradientRgbAt } from "./boosterConfig";

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * How rare a tier is, 0 (lowest tier) to 1 (tier 1). This is also the card's position on the tier colour gradient.
 */
export function tierRarity(tier: number, maxTier: number): number {
  if (maxTier <= 1) return 1;
  const clamped = Math.max(1, Math.min(maxTier, tier));
  return (maxTier - clamped) / (maxTier - 1);
}

/**
 * Strength of the reveal animation (0-1) for a rarity. Tier 1 is always 1; the lowest tier gets `minIntensity`.
 */
export function revealIntensity(rarity: number, cfg: { minIntensity: number; curve: number }): number {
  const min = clamp01(cfg.minIntensity);
  return clamp01(min + (1 - min) * Math.pow(clamp01(rarity), Math.max(0.1, cfg.curve)));
}

/**
 * `n` positions on the tier gradient that climb from the low end up to the card's own tier colour.
 * The last one is exactly the tier colour, so the outermost / final element of an effect always matches the card.
 */
export function paletteSteps(rarity: number, n: number): number[] {
  const r = clamp01(rarity);
  if (n <= 1) return [r];
  return Array.from({ length: n }, (_, k) => r * (0.15 + 0.85 * (k / (n - 1))));
}

/**
 * A colour on the tier gradient for use in shaders and unlit materials: the channels are written as they should
 * appear on screen (no colour-space conversion), matching the tier colours used in the rest of the UI.
 */
export function gradientColor(t: number, target: THREE.Color = new THREE.Color()): THREE.Color {
  const [r, g, b] = gradientRgbAt(t);
  return target.setRGB(r / 255, g / 255, b / 255);
}

/**
 * Glows are added on top of the scene, and the canvas is transparent (the page background shows through it).
 * A glow that wrote alpha 1 everywhere would punch an opaque black box around itself, so its shader returns
 * `glowOut(colour)`: the colour, plus an alpha that only rises where colour was actually added.
 */
export const GLOW_OUT_GLSL = /* glsl */ `
  vec4 glowOut(vec3 c) {
    return vec4(c, clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0));
  }
`;

/** Additive blending for colour *and* alpha, to be used with `glowOut` in the fragment shader. */
export function applyGlowBlending<T extends THREE.ShaderMaterial>(material: T): T {
  material.transparent = true;
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneFactor;
  material.blendEquationAlpha = THREE.AddEquation;
  material.blendSrcAlpha = THREE.OneFactor;
  material.blendDstAlpha = THREE.OneFactor;
  material.depthWrite = false;
  material.toneMapped = false;
  return material;
}
