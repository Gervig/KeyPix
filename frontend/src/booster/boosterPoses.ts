/**
 * Card poses for the booster stage, as plain functions of the flow state / time (no three.js, so they can be tested).
 * Camera: z 6.4, fov 38. Cards are 1.4 x 2.1 units.
 */
export type Pose = { x: number; y: number; z: number; s: number; rx: number; ry: number; rz: number };

export const CARD_W = 1.4;
export const CARD_H = 2.1;
const CARD_THICKNESS = 0.03;

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
export const easeInOutCubic = (t: number) => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
/** Overshoots past 1 and settles back, so a flip snaps into place. */
export const easeOutBack = (t: number, overshoot = 1.4) => {
  const x = clamp01(t);
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2);
};

/** Where the front card of the stack sits while browsing, and where an inspected card is shown. */
export const BROWSE_POSE = { x: 0, y: 0.22, z: 2.2, s: 1 };

/** The stage camera (it only shakes sideways during a reveal). */
export const CAMERA_POS = { x: 0, y: 0.15, z: 6.4 };

/**
 * Where to put a flat effect `depth` units behind a card. It is pushed back far enough that the card, even when it is
 * turning around, never dips behind it, and moved / scaled with the perspective so on screen it still looks like it is
 * right behind the card.
 */
export function behindCard(
  card: { x: number; y: number; z: number },
  depth: number,
): { x: number; y: number; z: number; scale: number } {
  const near = Math.max(0.5, CAMERA_POS.z - card.z);
  const k = (near + depth) / near;
  return {
    x: CAMERA_POS.x + (card.x - CAMERA_POS.x) * k,
    y: CAMERA_POS.y + (card.y - CAMERA_POS.y) * k,
    z: card.z - depth,
    scale: k,
  };
}

/** Timeline (seconds after the rip starts) of the scripted opening. */
export const OPEN_TIMELINE = {
  /** The top rips off */
  tear: 0.5,
  /** The stack starts rising out of the pack */
  rise: 0.55,
  riseDur: 0.9,
  /** The stack flies to the browse position */
  fly: 1.35,
  flyDur: 0.85,
  /** The empty pack falls away */
  drop: 1.4,
  /** Extra delay per card so the stack rises slightly staggered */
  stagger: 0.04,
};

export function openingDuration(count: number): number {
  return OPEN_TIMELINE.fly + OPEN_TIMELINE.flyDur + OPEN_TIMELINE.stagger * Math.max(0, count - 1);
}

const zero = { rx: 0, ry: 0, rz: 0 };

/** How many cards behind the front card show a sliver of their edge; deeper ones hide completely. */
export const STACK_VISIBLE_LEVELS = 3;

/** Pose of a card while browsing the stack; `rel` is its index minus the index of the front card. */
export function stackPose(rel: number, peek: number): Pose {
  if (rel === 0) return { ...BROWSE_POSE, ...zero };
  if (rel > 0) {
    // Not viewed yet: stacked right behind the front card, only a hint of the edges showing.
    const level = Math.min(rel, STACK_VISIBLE_LEVELS);
    return { x: peek * level, y: BROWSE_POSE.y + peek * 1.5 * level, z: BROWSE_POSE.z - 0.2 - 0.09 * (rel - 1), s: 1, ...zero };
  }
  // Already viewed: waiting just off the left edge of the stage, so "previous" can slide it back in.
  return { x: -7 - 0.2 * (-rel - 1), y: BROWSE_POSE.y - 0.15, z: BROWSE_POSE.z + 0.12, s: 0.92, rx: 0, ry: 0, rz: 0.32 };
}

/** Pose of a card in the row of cards ("line-up"). Idle bobbing is added by the caller. */
export function lineupPose(idx: number, count: number, anyFocused: boolean): Pose {
  const spreadX = Math.min(1.55, 6.2 / Math.max(1, count));
  const offset = idx - (count - 1) / 2;
  return {
    x: offset * spreadX,
    y: -Math.abs(offset) * 0.06,
    z: anyFocused ? -0.6 + idx * 0.03 : idx * 0.04,
    s: anyFocused ? 0.78 : 1,
    rx: 0,
    ry: 0,
    rz: anyFocused ? -offset * 0.055 : -offset * 0.055,
  };
}

/** The inspected card is centred and fully visible, with room for the status row at the bottom of the stage. */
export function focusPose(): Pose {
  return { ...BROWSE_POSE, ...zero };
}

export type PackInterior = {
  /** z of the middle of the pack's inside */
  centerZ: number;
  /** distance between the front and back wall */
  thickness: number;
  width: number;
  height: number;
};

export type EmergeGeometry = {
  insideScale: number;
  insideY: number;
  riseY: number;
  insideZ: number;
  zStep: number;
};

/** Where the cards sit inside the pack, how far they rise, and how tightly they are stacked. */
export function emergeGeometry(tearY: number, interior: PackInterior, count: number): EmergeGeometry {
  const insideScale = Math.min(1, (interior.width * 0.9) / CARD_W, (interior.height * 0.86) / CARD_H);
  const halfH = (CARD_H * insideScale) / 2;
  const free = interior.thickness * 0.8 - CARD_THICKNESS * insideScale;
  return {
    insideScale,
    // The whole card starts below the tear line, hidden by the front wall of the pack.
    insideY: tearY - 0.25 - halfH,
    // ...and rises until roughly its upper half sticks out of the torn opening.
    riseY: tearY - 0.2,
    insideZ: interior.centerZ,
    zStep: Math.min(0.006, Math.max(0.0015, free / Math.max(1, count - 1))),
  };
}

export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
    s: lerp(a.s, b.s, t),
    rx: lerp(a.rx, b.rx, t),
    ry: lerp(a.ry, b.ry, t),
    rz: lerp(a.rz, b.rz, t),
  };
}

/** Scripted pose of card `idx` at `t` seconds into the opening: inside the pack, rising out, flying to the browse spot. */
export function emergePose(idx: number, count: number, t: number, geo: EmergeGeometry, peek: number): Pose {
  const T = OPEN_TIMELINE;
  const delay = idx * T.stagger;
  const rise = easeOutCubic((t - T.rise - delay) / T.riseDur);
  const fly = easeInOutCubic((t - T.fly - delay) / T.flyDur);
  // The cards fan out a touch while rising, then square up again for the stack.
  const fan = (idx - (count - 1) / 2) * 0.035 * Math.sin(Math.PI * clamp01(rise)) * (1 - fly);
  const hold: Pose = {
    x: 0,
    y: lerp(geo.insideY, geo.riseY, rise),
    z: geo.insideZ - idx * geo.zStep,
    s: geo.insideScale,
    rx: 0,
    ry: 0,
    rz: fan,
  };
  return lerpPose(hold, stackPose(idx, peek), fly);
}
