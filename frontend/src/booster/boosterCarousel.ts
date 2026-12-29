import type { BoosterPackRingConfig } from "./boosterPacksConfig";

/**
 * Layout of the pack selection: the packs stand on a circle (seen from the front, a little from above), the pack that is
 * "picked" is the one in front and the circle turns to bring the next one round. Everything here is pure maths, so it
 * can be tested without a canvas.
 */

type LayoutConfig = Pick<BoosterPackRingConfig, "slots" | "spacing" | "minRadius">;
type SlotConfig = Pick<BoosterPackRingConfig, "rise" | "sideTurn" | "backDim">;

export type RingLayout = {
  count: number;
  /** Angle between two neighbouring packs */
  step: number;
  radius: number;
  /** More packs than the circle has room for: the ones at the very back are hidden (and fade in/out as they come round) */
  overflows: boolean;
  /** The circle has this many places */
  slots: number;
};

/** Where one pack stands. Position and rotation are for the group that holds the pack; the front pack is at the origin. */
export type RingSlot = {
  x: number;
  y: number;
  z: number;
  /** Rotation around the vertical axis; the packs at the sides turn a little towards the middle */
  yaw: number;
  scale: number;
  /** Brightness: 1 at the front, `backDim` at the back */
  dim: number;
  /** 0-1: 0 = hidden (on the far side of a big ring), 1 = fully there */
  appear: number;
};

const TAU = Math.PI * 2;

export function ringLayout(count: number, cfg: LayoutConfig): RingLayout {
  const slots = Math.max(2, Math.round(cfg.slots));
  const n = Math.max(1, Math.round(count));
  const step = TAU / Math.min(n, slots);
  // The distance between two neighbours along the chord is `spacing`, but the circle never gets tighter than `minRadius`.
  const radius = Math.max(cfg.minRadius, cfg.spacing / (2 * Math.sin(step / 2)));
  return { count: n, step, radius, overflows: n > slots, slots };
}

/** The shortest signed distance on a ring of `count` places: always within [-count/2, count/2]. */
export function wrapRel(delta: number, count: number): number {
  if (count <= 0) return 0;
  return delta - count * Math.round(delta / count);
}

/** Position of one pack on the ring for a (fractional) distance `rel` from the front. */
export function ringSlot(rel: number, layout: RingLayout, cfg: SlotConfig): RingSlot {
  const angle = rel * layout.step;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const depth = layout.radius * (1 - c); // how far behind the front pack
  const back = (1 - c) / 2; // 0 at the front, 1 straight behind
  // On a big ring the packs past the back of the circle would stand on top of each other: they shrink away instead.
  const appear = layout.overflows ? clamp01(layout.slots / 2 - Math.abs(rel)) : 1;
  return {
    x: layout.radius * s,
    y: cfg.rise * depth,
    z: -depth,
    yaw: -s * cfg.sideTurn,
    scale: smooth(appear),
    dim: 1 - (1 - cfg.backDim) * Math.pow(back, 0.6),
    appear,
  };
}

/**
 * Plays the ring's entrance and exit on top of a pack's place on the ring.
 * `intro` (0 -> 1): the packs unfold out of the front pack. `collapse` (0 -> 1): the packs that were not picked shrink away.
 */
export function transitionSlot(slot: RingSlot, isFocus: boolean, collapse: number, intro: number): RingSlot {
  if (isFocus) return slot;
  const unfold = easeOutCubic(clamp01(intro));
  const gone = easeInCubic(clamp01(collapse));
  return {
    ...slot,
    x: slot.x * unfold,
    y: slot.y * unfold - gone * 0.7,
    z: slot.z * unfold,
    yaw: slot.yaw * unfold,
    scale: slot.scale * unfold * (1 - gone),
  };
}

/** The pack that is in front when the ring stands at `pos`. */
export function indexAt(pos: number, count: number): number {
  if (count <= 0) return 0;
  const i = Math.round(pos) % count;
  return i < 0 ? i + count : i;
}

/** The ring position to turn to for pack `index`, going the short way round from `current`. */
export function retarget(current: number, index: number, count: number): number {
  if (count <= 0) return 0;
  return current + wrapRel(index - current, count);
}

/** Moves `current` towards `target` smoothly (frame rate independent) and lands on it exactly. */
export function easeToward(current: number, target: number, dtSeconds: number, speed: number): number {
  const next = current + (target - current) * (1 - Math.exp(-speed * Math.max(0, dtSeconds)));
  return Math.abs(target - next) < 0.0005 ? target : next;
}

/** Whether pack `index` is close enough to the front for the ring to need it right now (with `margin` packs to spare). */
export function isNearFront(index: number, pos: number, layout: RingLayout, margin = 0): boolean {
  const rel = Math.abs(wrapRel(index - pos, layout.count));
  if (!layout.overflows) return true;
  return rel < layout.slots / 2 + margin;
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smooth(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInCubic(t: number): number {
  return t * t * t;
}
