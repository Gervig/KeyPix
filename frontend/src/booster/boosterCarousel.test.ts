import { describe, expect, it } from "vitest";
import { boosterPacksConfig } from "./boosterPacksConfig";
import {
  easeToward,
  indexAt,
  isNearFront,
  retarget,
  ringLayout,
  ringSlot,
  transitionSlot,
  wrapRel,
} from "./boosterCarousel";

const ring = boosterPacksConfig.ring;

describe("wrapRel", () => {
  it("takes the short way round the ring", () => {
    expect(wrapRel(1, 8)).toBe(1);
    expect(wrapRel(7, 8)).toBe(-1);
    expect(wrapRel(-7, 8)).toBe(1);
    expect(wrapRel(0, 8)).toBe(0);
    expect(Math.abs(wrapRel(12, 8))).toBeCloseTo(4); // straight behind: either way is the same distance
    expect(wrapRel(9, 8)).toBeCloseTo(1);
    expect(wrapRel(0.4, 3)).toBeCloseTo(0.4);
  });

  it("is harmless for an empty ring", () => {
    expect(wrapRel(3, 0)).toBe(0);
  });
});

describe("ringLayout", () => {
  it("shares the circle between a few packs", () => {
    const l = ringLayout(4, ring);
    expect(l.step).toBeCloseTo(Math.PI / 2);
    expect(l.overflows).toBe(false);
  });

  it("never lets the circle get tighter than the minimum radius", () => {
    expect(ringLayout(3, ring).radius).toBeGreaterThanOrEqual(ring.minRadius);
    expect(ringLayout(6, { ...ring, minRadius: 0.1 }).radius).toBeCloseTo(ring.spacing); // chord of a sixth of a circle = radius
  });

  it("keeps neighbours `spacing` apart on a bigger circle", () => {
    const l = ringLayout(40, { ...ring, minRadius: 0.1 });
    const a = ringSlot(0, l, ring);
    const b = ringSlot(1, l, ring);
    // (the pack stands higher at the back, so only measure the ground plane)
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(ring.spacing, 5);
  });

  it("looks the same for every ring that is full: the step stops shrinking at `slots`", () => {
    expect(ringLayout(10, ring).step).toBeCloseTo(ringLayout(40, ring).step);
    expect(ringLayout(11, ring).overflows).toBe(true);
    expect(ringLayout(10, ring).overflows).toBe(false);
  });
});

describe("ringSlot", () => {
  const layout = ringLayout(8, ring);

  it("puts the front pack at the origin, undimmed", () => {
    const s = ringSlot(0, layout, ring);
    expect(s.x).toBeCloseTo(0);
    expect(s.y).toBeCloseTo(0);
    expect(s.z).toBeCloseTo(0);
    expect(s.yaw).toBeCloseTo(0);
    expect(s.scale).toBe(1);
    expect(s.dim).toBe(1);
  });

  it("is a mirror image left and right", () => {
    const a = ringSlot(2, layout, ring);
    const b = ringSlot(-2, layout, ring);
    expect(a.x).toBeCloseTo(-b.x);
    expect(a.y).toBeCloseTo(b.y);
    expect(a.z).toBeCloseTo(b.z);
    expect(a.yaw).toBeCloseTo(-b.yaw);
    expect(a.dim).toBeCloseTo(b.dim);
  });

  it("turns the side packs towards the middle", () => {
    expect(ringSlot(1, layout, ring).yaw).toBeLessThan(0); // right side turns to the left
    expect(ringSlot(-1, layout, ring).yaw).toBeGreaterThan(0);
  });

  it("lets the back of the ring stand higher, further away and darker", () => {
    const front = ringSlot(0, layout, ring);
    const side = ringSlot(2, layout, ring);
    const back = ringSlot(4, layout, ring);
    expect(back.z).toBeLessThan(side.z);
    expect(side.z).toBeLessThan(front.z);
    expect(back.y).toBeGreaterThan(side.y);
    expect(back.dim).toBeCloseTo(ring.backDim);
    expect(side.dim).toBeLessThan(1);
    expect(side.dim).toBeGreaterThan(ring.backDim);
    expect(back.x).toBeCloseTo(0);
  });

  it("goes continuously through the back of the circle", () => {
    const a = ringSlot(3.999, layout, ring);
    const b = ringSlot(-3.999, layout, ring);
    expect(Math.abs(a.x - b.x)).toBeLessThan(0.05);
    expect(Math.abs(a.z - b.z)).toBeLessThan(0.05);
  });

  it("shows every pack of a ring that is not full", () => {
    for (let rel = -4; rel <= 4; rel += 0.5) expect(ringSlot(rel, layout, ring).appear).toBe(1);
  });

  it("fades out the packs on the far side of a ring that is too full", () => {
    const big = ringLayout(30, ring);
    expect(ringSlot(0, big, ring).appear).toBe(1);
    expect(ringSlot(ring.slots / 2 - 1, big, ring).appear).toBe(1);
    expect(ringSlot(ring.slots / 2 - 0.5, big, ring).appear).toBeCloseTo(0.5);
    expect(ringSlot(ring.slots / 2, big, ring).appear).toBe(0);
    expect(ringSlot(ring.slots / 2 + 3, big, ring).scale).toBe(0);
    expect(ringSlot(-(ring.slots / 2) + 0.25, big, ring).scale).toBeGreaterThan(0);
  });
});

describe("transitionSlot", () => {
  const layout = ringLayout(8, ring);
  const side = ringSlot(2, layout, ring);

  it("leaves the picked pack alone", () => {
    expect(transitionSlot(side, true, 1, 0)).toEqual(side);
  });

  it("changes nothing when the ring is complete", () => {
    expect(transitionSlot(side, false, 0, 1)).toEqual(side);
  });

  it("unfolds the other packs out of the front pack", () => {
    const start = transitionSlot(side, false, 0, 0);
    expect(start.x).toBeCloseTo(0);
    expect(start.z).toBeCloseTo(0);
    expect(start.scale).toBeCloseTo(0);
    const half = transitionSlot(side, false, 0, 0.5);
    expect(half.scale).toBeGreaterThan(0);
    expect(half.scale).toBeLessThan(side.scale);
  });

  it("shrinks the packs that were not picked", () => {
    expect(transitionSlot(side, false, 1, 1).scale).toBeCloseTo(0);
    const half = transitionSlot(side, false, 0.5, 1);
    expect(half.scale).toBeGreaterThan(0);
    expect(half.scale).toBeLessThan(side.scale);
  });
});

describe("turning the ring", () => {
  it("finds the pack in front", () => {
    expect(indexAt(0, 5)).toBe(0);
    expect(indexAt(2.4, 5)).toBe(2);
    expect(indexAt(2.6, 5)).toBe(3);
    expect(indexAt(5, 5)).toBe(0);
    expect(indexAt(-1, 5)).toBe(4);
    expect(indexAt(-6.2, 5)).toBe(4);
    expect(indexAt(3, 0)).toBe(0);
  });

  it("retargets the short way round, also past the end", () => {
    expect(retarget(0, 1, 6)).toBe(1);
    expect(retarget(0, 5, 6)).toBe(-1);
    expect(retarget(5, 0, 6)).toBe(6);
    expect(retarget(6, 1, 6)).toBe(7);
    expect(retarget(2, 2, 6)).toBe(2);
    expect(indexAt(retarget(11, 3, 8), 8)).toBe(3);
  });

  it("eases towards the target and lands on it", () => {
    let pos = 0;
    let last = 0;
    for (let i = 0; i < 20; i += 1) {
      pos = easeToward(pos, 3, 1 / 60, ring.turnSpeed);
      expect(pos).toBeGreaterThanOrEqual(last);
      last = pos;
    }
    expect(pos).toBeGreaterThan(0);
    expect(pos).toBeLessThan(3);
    for (let i = 0; i < 600; i += 1) pos = easeToward(pos, 3, 1 / 60, ring.turnSpeed);
    expect(pos).toBe(3);
    expect(easeToward(1, 5, 0, 7)).toBe(1);
  });

  it("is frame rate independent", () => {
    let a = 0;
    for (let i = 0; i < 30; i += 1) a = easeToward(a, 2, 1 / 60, 7);
    let b = 0;
    for (let i = 0; i < 15; i += 1) b = easeToward(b, 2, 1 / 30, 7);
    expect(a).toBeCloseTo(b, 4);
  });
});

describe("isNearFront", () => {
  it("needs every pack of a ring that is not full", () => {
    const l = ringLayout(6, ring);
    for (let i = 0; i < 6; i += 1) expect(isNearFront(i, 0, l)).toBe(true);
  });

  it("only needs the packs in front of the back of a big ring", () => {
    const l = ringLayout(30, ring);
    expect(isNearFront(0, 0, l)).toBe(true);
    expect(isNearFront(4, 0, l)).toBe(true);
    expect(isNearFront(29, 0, l)).toBe(true);
    expect(isNearFront(15, 0, l)).toBe(false);
    expect(isNearFront(5, 0, l)).toBe(false);
    expect(isNearFront(5, 0, l, 1)).toBe(true);
    expect(isNearFront(1, 28, l)).toBe(true); // wraps round the end
  });
});
