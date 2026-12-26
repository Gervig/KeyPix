import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { gradientRgbAt } from "./boosterConfig";
import { GLOW_OUT_GLSL, applyGlowBlending, gradientColor, paletteSteps, revealIntensity, tierRarity } from "./boosterTierFx";

const cfg = { minIntensity: 0.25, curve: 2.2 };

describe("tierRarity", () => {
  it("is 1 for tier 1 and 0 for the lowest tier", () => {
    expect(tierRarity(1, 9)).toBe(1);
    expect(tierRarity(9, 9)).toBe(0);
    expect(tierRarity(5, 9)).toBeCloseTo(0.5, 10);
  });

  it("clamps tiers outside the range and copes with a single tier", () => {
    expect(tierRarity(0, 9)).toBe(1);
    expect(tierRarity(40, 9)).toBe(0);
    expect(tierRarity(1, 1)).toBe(1);
  });

  it("matches the position of the tier colour on the gradient", () => {
    const [r, g, b] = gradientRgbAt(tierRarity(1, 39));
    expect([r, g, b]).toEqual([217, 187, 38]);
  });
});

describe("revealIntensity", () => {
  it("is full for tier 1 and the configured minimum for the lowest tier", () => {
    expect(revealIntensity(1, cfg)).toBe(1);
    expect(revealIntensity(0, cfg)).toBeCloseTo(0.25, 10);
  });

  it("only goes up with rarity and stays within 0-1", () => {
    let previous = -1;
    for (let r = 0; r <= 1.0001; r += 0.05) {
      const value = revealIntensity(r, cfg);
      expect(value).toBeGreaterThanOrEqual(previous);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }
  });

  it("a higher curve keeps the big effects for the rarest tiers", () => {
    expect(revealIntensity(0.5, { minIntensity: 0.25, curve: 3 })).toBeLessThan(revealIntensity(0.5, { minIntensity: 0.25, curve: 1 }));
  });

  it("clamps silly config values", () => {
    expect(revealIntensity(0.5, { minIntensity: 5, curve: 1 })).toBe(1);
    expect(revealIntensity(0.5, { minIntensity: -5, curve: 1 })).toBeCloseTo(0.5, 10);
  });
});

describe("paletteSteps", () => {
  it("ends on the card's own tier colour and climbs towards it", () => {
    const steps = paletteSteps(0.8, 4);
    expect(steps).toHaveLength(4);
    expect(steps[3]).toBeCloseTo(0.8, 10);
    for (let i = 1; i < steps.length; i += 1) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    expect(steps[0]).toBeCloseTo(0.12, 10);
  });

  it("a single step is the tier colour", () => {
    expect(paletteSteps(0.6, 1)).toEqual([0.6]);
  });
});

describe("gradientColor", () => {
  it("writes the gradient channels as they appear on screen", () => {
    const gold = gradientColor(1);
    expect(gold.r).toBeCloseTo(217 / 255, 6);
    expect(gold.g).toBeCloseTo(187 / 255, 6);
    expect(gold.b).toBeCloseTo(38 / 255, 6);
  });

  it("fills a given target colour", () => {
    const target = new THREE.Color();
    expect(gradientColor(0, target)).toBe(target);
    expect(target.b).toBeCloseTo(217 / 255, 6);
  });
});

describe("glow blending", () => {
  it("adds colour and alpha, so a glow never writes opaque black around itself", () => {
    const material = applyGlowBlending(new THREE.ShaderMaterial());
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.blending).toBe(THREE.CustomBlending);
    expect(material.blendSrc).toBe(THREE.OneFactor);
    expect(material.blendDst).toBe(THREE.OneFactor);
    expect(material.blendSrcAlpha).toBe(THREE.OneFactor);
    expect(material.blendDstAlpha).toBe(THREE.OneFactor);
  });

  it("the shader helper derives alpha from the brightest channel", () => {
    expect(GLOW_OUT_GLSL).toContain("max(c.r, max(c.g, c.b))");
  });
});
