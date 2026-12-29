import type { BoosterRevealConfig } from "./boosterConfig";
import { easeInOutCubic, clamp01, lerp } from "./boosterPoses";
import { revealIntensity } from "./boosterTierFx";

/**
 * Progress (0 -> 1) of the half turn. It starts gently, is exactly halfway in the middle of the flip (the card is edge-on
 * there, which is when the burst goes off) and overshoots a little at the end before it settles.
 */
export function flipProgress(u: number): number {
  const x = clamp01(u);
  return easeInOutCubic(x) + 0.07 * Math.sin(Math.PI * clamp01((x - 0.7) / 0.3));
}

/**
 * Timing and strength of the final card's reveal. Everything scales with the card's rarity, so a tier 1 card gets the
 * longest charge-up, the most rings / particles, the brightest flash and a camera shake, a low tier card a short, mild flip.
 */
export type RevealPlan = {
  rarity: number;
  intensity: number;
  /** seconds the card trembles and energy gathers */
  charge: number;
  /** seconds of the half turn */
  flip: number;
  /** seconds from the end of the flip until the line-up may start */
  settle: number;
  total: number;
  /** moment (seconds) the card is edge-on and the burst goes off */
  burstAt: number;
  ringCount: number;
  burstCount: number;
  chargeCount: number;
  rayCount: number;
  flash: number;
  shake: number;
  /** vertical pillar of light behind the card (rarest tiers) */
  beam: boolean;
  /** a second, delayed burst (rarest tiers) */
  secondBurst: boolean;
};

export function makeRevealPlan(rarity: number, cfg: BoosterRevealConfig): RevealPlan {
  const i = revealIntensity(rarity, cfg);
  const speed = Math.max(0.25, cfg.speed);
  const charge = lerp(0.55, 1.05, i) / speed;
  const flip = lerp(0.6, 0.75, i) / speed;
  const settle = lerp(0.55, 1.15, i) / speed;
  return {
    rarity,
    intensity: i,
    charge,
    flip,
    settle,
    total: charge + flip + settle,
    burstAt: charge + flip * 0.5,
    ringCount: 1 + Math.round(3 * i),
    burstCount: Math.round(70 + 430 * i),
    chargeCount: Math.round(40 + 160 * i),
    rayCount: 6 + 2 * Math.round(5 * i),
    flash: 0.2 + 0.4 * i,
    shake: cfg.cameraShake ? 0.14 * Math.pow(i, 1.5) : 0,
    beam: i >= 0.8,
    secondBurst: i >= 0.9,
  };
}

export type RevealPose = {
  /** absolute card rotation around Y (PI = back facing the viewer, 0 = front) */
  rotY: number;
  /** offsets on top of the card's normal pose */
  dx: number;
  dy: number;
  dz: number;
  dr: number;
  /** multiplier on the card's scale */
  scale: number;
};

/** The card's motion during the reveal, `t` seconds after it starts. */
export function revealPose(plan: RevealPlan, t: number): RevealPose {
  const i = plan.intensity;
  const charge = clamp01(t / plan.charge);
  const flipU = clamp01((t - plan.charge) / plan.flip);
  const after = clamp01((t - plan.charge - plan.flip) / plan.settle);

  // Trembling that builds up during the charge and dies right away when the card turns.
  const tremble = (0.006 + 0.022 * i) * charge * charge * (1 - flipU);
  const dx = (Math.sin(t * 61) * 0.6 + Math.sin(t * 97 + 1.3) * 0.4) * tremble;
  const dy = (Math.sin(t * 53 + 0.7) * 0.6 + Math.sin(t * 89) * 0.4) * tremble + Math.sin(Math.PI * flipU) * (0.12 + 0.16 * i);
  const dr = Math.sin(t * 73) * tremble * 0.8;

  const lift = (1 - after) * (charge * charge * (0.12 + 0.22 * i) + flipU * 0.1);
  const scale = 1 + 0.03 * charge * (1 - after) + (0.06 + 0.07 * i) * Math.sin(Math.PI * flipU) * (1 - after * 0.5);

  return { rotY: Math.PI * (1 - flipProgress(flipU)), dx, dy, dz: lift, dr, scale };
}
