import { describe, expect, it } from "vitest";
import {
  BROWSE_POSE,
  CAMERA_POS,
  CARD_H,
  OPEN_TIMELINE,
  STACK_VISIBLE_LEVELS,
  behindCard,
  emergeGeometry,
  emergePose,
  focusPose,
  lineupPose,
  openingDuration,
  stackPose,
  type PackInterior,
} from "./boosterPoses";

const PEEK = 0.04;
const interior: PackInterior = { centerZ: 0, thickness: 0.1, width: 1.8, height: 2.9 };

describe("stackPose", () => {
  it("shows the front card in the browse spot", () => {
    expect(stackPose(0, PEEK)).toMatchObject({ x: BROWSE_POSE.x, y: BROWSE_POSE.y, z: BROWSE_POSE.z, s: 1, rx: 0, ry: 0, rz: 0 });
  });

  it("stacks unseen cards behind the front card, each one a little deeper and further out", () => {
    const poses = [1, 2, 3].map((rel) => stackPose(rel, PEEK));
    poses.forEach((pose, i) => {
      expect(pose.z).toBeLessThan(i === 0 ? BROWSE_POSE.z : poses[i - 1].z);
      expect(pose.x).toBeGreaterThan(i === 0 ? 0 : poses[i - 1].x);
      expect(pose.y).toBeGreaterThan(i === 0 ? BROWSE_POSE.y : poses[i - 1].y);
    });
  });

  it("only the first few cards show an edge, deeper ones hide completely", () => {
    const last = stackPose(STACK_VISIBLE_LEVELS, PEEK);
    const deeper = stackPose(STACK_VISIBLE_LEVELS + 3, PEEK);
    expect(deeper.x).toBe(last.x);
    expect(deeper.y).toBe(last.y);
    expect(deeper.z).toBeLessThan(last.z);
  });

  it("a peek of 0 hides the stack edges entirely", () => {
    const pose = stackPose(2, 0);
    expect(pose.x).toBe(0);
    expect(pose.y).toBe(BROWSE_POSE.y);
  });

  it("parks cards that were already seen off-screen to the left", () => {
    for (const rel of [-1, -2, -4]) {
      expect(stackPose(rel, PEEK).x).toBeLessThan(-6);
    }
  });
});

describe("lineupPose", () => {
  it("spreads the cards symmetrically around the middle", () => {
    const count = 5;
    const poses = Array.from({ length: count }, (_, i) => lineupPose(i, count, false));
    expect(poses[2].x).toBeCloseTo(0, 10);
    for (let i = 0; i < count; i += 1) {
      expect(poses[i].x + poses[count - 1 - i].x).toBeCloseTo(0, 10);
      expect(poses[i].rz + poses[count - 1 - i].rz).toBeCloseTo(0, 10);
    }
    expect(poses[1].x - poses[0].x).toBeGreaterThan(1); // neighbours may overlap a little, but every card stays mostly visible
  });

  it("pushes the line-up back and smaller while a card is inspected", () => {
    const idle = lineupPose(1, 5, false);
    const dimmed = lineupPose(1, 5, true);
    expect(dimmed.z).toBeLessThan(idle.z);
    expect(dimmed.s).toBeLessThan(idle.s);
    expect(focusPose()).toMatchObject({ x: BROWSE_POSE.x, y: BROWSE_POSE.y, z: BROWSE_POSE.z });
  });
});

describe("behindCard", () => {
  it("moves an effect back by the given depth", () => {
    const placed = behindCard({ x: 0.3, y: 0.5, z: 2.2 }, 0.9);
    expect(placed.z).toBeCloseTo(1.3, 10);
    expect(placed.scale).toBeGreaterThan(1);
  });

  it("keeps it on the same line of sight, so on screen it still sits right behind the card", () => {
    const card = { x: 0.8, y: -0.4, z: 2.5 };
    const placed = behindCard(card, 1.1);
    const screen = (p: { x: number; y: number; z: number }) => ({
      x: (p.x - CAMERA_POS.x) / (CAMERA_POS.z - p.z),
      y: (p.y - CAMERA_POS.y) / (CAMERA_POS.z - p.z),
    });
    expect(screen(placed).x).toBeCloseTo(screen(card).x, 10);
    expect(screen(placed).y).toBeCloseTo(screen(card).y, 10);
  });

  it("scaled by the same factor it looks as big as the card's own plane", () => {
    const card = { x: 0, y: 0, z: 2.2 };
    const placed = behindCard(card, 0.9);
    const apparent = (z: number, size: number) => size / (CAMERA_POS.z - z);
    expect(apparent(placed.z, placed.scale)).toBeCloseTo(apparent(card.z, 1), 10);
  });

  it("a card with no depth is untouched", () => {
    const card = { x: 1, y: 2, z: 0.5 };
    expect(behindCard(card, 0)).toEqual({ ...card, scale: 1 });
  });
});

describe("opening the pack", () => {
  it("takes longer with more cards, but only slightly", () => {
    expect(openingDuration(5)).toBeGreaterThan(openingDuration(1));
    expect(openingDuration(5)).toBeLessThan(openingDuration(1) + 0.5);
    expect(openingDuration(0)).toBe(openingDuration(1));
    expect(openingDuration(1)).toBeGreaterThan(OPEN_TIMELINE.fly);
  });

  it("emergeGeometry keeps the cards inside the pack, with the whole stack below the tear", () => {
    const tearY = 1.2;
    const geo = emergeGeometry(tearY, interior, 5);
    expect(geo.insideScale).toBeGreaterThan(0);
    expect(geo.insideScale).toBeLessThanOrEqual(1);
    const topEdge = geo.insideY + (CARD_H * geo.insideScale) / 2;
    expect(topEdge).toBeLessThan(tearY);
    expect(geo.riseY).toBeGreaterThan(geo.insideY);
    expect(geo.zStep).toBeGreaterThanOrEqual(0.0015);
    expect(geo.zStep).toBeLessThanOrEqual(0.006);
    // the whole stack fits between the front and back wall
    expect(geo.zStep * 4).toBeLessThan(interior.thickness);
  });

  it("emergeGeometry shrinks the cards to fit a small pack", () => {
    const small = emergeGeometry(1, { ...interior, width: 1, height: 1.6 }, 5);
    expect(small.insideScale).toBeLessThan(1);
  });

  it("the cards start hidden inside the pack and end exactly in the browse stack", () => {
    const geo = emergeGeometry(1.2, interior, 5);
    for (let i = 0; i < 5; i += 1) {
      const start = emergePose(i, 5, 0, geo, PEEK);
      expect(start.y).toBeCloseTo(geo.insideY, 10);
      expect(start.s).toBeCloseTo(geo.insideScale, 10);
      expect(start.z).toBeCloseTo(geo.insideZ - i * geo.zStep, 10);

      const end = emergePose(i, 5, openingDuration(5) + 0.01, geo, PEEK);
      const target = stackPose(i, PEEK);
      expect(end.x).toBeCloseTo(target.x, 6);
      expect(end.y).toBeCloseTo(target.y, 6);
      expect(end.z).toBeCloseTo(target.z, 6);
      expect(end.s).toBeCloseTo(target.s, 6);
      expect(end.rz).toBeCloseTo(0, 6);
    }
  });

  it("the cards rise one after the other and never leave the pack sideways", () => {
    const geo = emergeGeometry(1.2, interior, 5);
    const midRise = OPEN_TIMELINE.rise + OPEN_TIMELINE.riseDur * 0.4;
    const heights = Array.from({ length: 5 }, (_, i) => emergePose(i, 5, midRise, geo, PEEK).y);
    for (let i = 1; i < 5; i += 1) expect(heights[i]).toBeLessThanOrEqual(heights[i - 1]);
    for (let t = 0; t <= OPEN_TIMELINE.fly; t += 0.05) {
      for (let i = 0; i < 5; i += 1) expect(emergePose(i, 5, t, geo, PEEK).x).toBeCloseTo(0, 10);
    }
  });
});
