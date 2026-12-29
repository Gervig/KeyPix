import { describe, expect, it } from "vitest";
import type { BoosterRevealConfig } from "./boosterConfig";
import { flipProgress, makeRevealPlan, revealPose } from "./boosterRevealPlan";

const cfg: BoosterRevealConfig = { enabled: true, maxTier: 10, minIntensity: 0.25, curve: 2.2, cameraShake: true, speed: 1 };

describe("makeRevealPlan", () => {
  it("scales every effect with the card's rarity", () => {
    const common = makeRevealPlan(0, cfg);
    const mid = makeRevealPlan(0.6, cfg);
    const rare = makeRevealPlan(1, cfg);

    expect(common.intensity).toBeCloseTo(0.25, 10);
    expect(rare.intensity).toBe(1);

    for (const key of ["intensity", "charge", "total", "ringCount", "burstCount", "chargeCount", "rayCount", "flash", "shake"] as const) {
      expect(mid[key]).toBeGreaterThanOrEqual(common[key]);
      expect(rare[key]).toBeGreaterThanOrEqual(mid[key]);
    }
    expect(rare.ringCount).toBeGreaterThan(common.ringCount);
    expect(rare.burstCount).toBeGreaterThan(common.burstCount * 2);
  });

  it("keeps the pillar of light and the second burst for the rarest cards", () => {
    expect(makeRevealPlan(1, cfg)).toMatchObject({ beam: true, secondBurst: true });
    expect(makeRevealPlan(0.3, cfg)).toMatchObject({ beam: false, secondBurst: false });
  });

  it("goes off when the card is edge-on, halfway through the flip", () => {
    for (const rarity of [0, 0.5, 1]) {
      const plan = makeRevealPlan(rarity, cfg);
      expect(plan.burstAt).toBeCloseTo(plan.charge + plan.flip / 2, 10);
      expect(plan.total).toBeCloseTo(plan.charge + plan.flip + plan.settle, 10);
      expect(plan.ringCount).toBeGreaterThanOrEqual(1);
      expect(plan.ringCount).toBeLessThanOrEqual(4);
    }
  });

  it("can switch the camera shake off", () => {
    expect(makeRevealPlan(1, cfg).shake).toBeGreaterThan(0);
    expect(makeRevealPlan(1, { ...cfg, cameraShake: false }).shake).toBe(0);
  });

  it("speed shortens every duration", () => {
    const normal = makeRevealPlan(1, cfg);
    const fast = makeRevealPlan(1, { ...cfg, speed: 2 });
    expect(fast.total).toBeCloseTo(normal.total / 2, 10);
    expect(fast.burstAt).toBeCloseTo(normal.burstAt / 2, 10);
    expect(makeRevealPlan(1, { ...cfg, speed: 0 }).total).toBeLessThan(normal.total * 5);
  });
});

describe("flipProgress", () => {
  it("runs from 0 to 1 and is exactly halfway in the middle", () => {
    expect(flipProgress(0)).toBe(0);
    expect(flipProgress(0.5)).toBeCloseTo(0.5, 12);
    expect(flipProgress(1)).toBeCloseTo(1, 12);
    expect(flipProgress(-3)).toBe(0);
    expect(flipProgress(7)).toBeCloseTo(1, 12);
  });

  it("starts gently and only overshoots near the end", () => {
    let previous = 0;
    for (let u = 0.01; u <= 0.7; u += 0.01) {
      const value = flipProgress(u);
      expect(value).toBeGreaterThanOrEqual(previous);
      expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }
    const peak = Math.max(...Array.from({ length: 101 }, (_, i) => flipProgress(i / 100)));
    expect(peak).toBeGreaterThan(1.02);
    expect(peak).toBeLessThan(1.12);
  });
});

describe("revealPose", () => {
  const plan = makeRevealPlan(1, cfg);

  it("starts face-down and still", () => {
    const pose = revealPose(plan, 0);
    expect(pose.rotY).toBeCloseTo(Math.PI, 10);
    expect(pose.dx).toBeCloseTo(0, 10);
    expect(pose.dz).toBeCloseTo(0, 10);
    expect(pose.scale).toBeCloseTo(1, 10);
  });

  it("is edge-on at the moment of the burst", () => {
    expect(revealPose(plan, plan.burstAt).rotY).toBeCloseTo(Math.PI / 2, 10);
  });

  it("ends face-up with every offset back at zero, so the line-up can take over without a jump", () => {
    const pose = revealPose(plan, plan.total);
    expect(pose.rotY).toBeCloseTo(0, 10);
    expect(Math.abs(pose.dx)).toBeLessThan(1e-9);
    expect(Math.abs(pose.dy)).toBeLessThan(1e-9);
    expect(Math.abs(pose.dz)).toBeLessThan(1e-9);
    expect(Math.abs(pose.dr)).toBeLessThan(1e-9);
    expect(pose.scale).toBeCloseTo(1, 9);
  });

  it("never turns the card more than a few degrees past face-up", () => {
    for (let t = 0; t <= plan.total; t += 0.01) {
      const { rotY } = revealPose(plan, t);
      expect(rotY).toBeLessThanOrEqual(Math.PI + 1e-9);
      expect(rotY).toBeGreaterThan(-0.25);
    }
  });

  it("is calmer for a common card", () => {
    const calm = makeRevealPlan(0, cfg);
    const peakScale = (p: typeof plan) => Math.max(...Array.from({ length: 300 }, (_, i) => revealPose(p, (i / 299) * p.total).scale));
    expect(peakScale(calm)).toBeLessThan(peakScale(plan));
  });
});
