import { describe, expect, it } from "vitest";
import { boosterConfig } from "./boosterConfig";
import { OPEN_TIMELINE } from "./boosterPoses";
import { makeRevealPlan } from "./boosterRevealPlan";
import { placeCue, revealCues, ripCues, SOUND_NAMES, soundUrls } from "./boosterSoundPlan";

describe("soundUrls", () => {
  it("tries the user's files first, then the generated default", () => {
    const urls = soundUrls("pack_tear", boosterConfig.sound);
    expect(urls[0]).toBe("/sounds/custom/pack_tear.wav");
    expect(urls[1]).toBe("/sounds/custom/pack_tear.mp3");
    expect(urls[urls.length - 1]).toBe("/sounds/default/pack_tear.wav");
  });
  it("tolerates trailing slashes and dotted extensions", () => {
    const urls = soundUrls("x", { customFolder: "/c/", fallbackFolder: "/d//", extensions: [".ogg"] });
    expect(urls).toEqual(["/c/x.ogg", "/d/x.wav"]);
  });
});

describe("ripCues", () => {
  it("follows the opening timeline in order", () => {
    const cues = ripCues();
    expect(cues.map((c) => c.name)).toEqual(["pack_crinkle", "pack_tear", "cards_slide", "pack_drop", "stack_land"]);
    expect(cues.find((c) => c.name === "pack_tear")!.at).toBe(OPEN_TIMELINE.tear);
    for (let i = 1; i < cues.length; i += 1) expect(cues[i].at).toBeGreaterThanOrEqual(cues[i - 1].at);
  });
});

describe("revealCues", () => {
  const names = (rarity: number) => revealCues(makeRevealPlan(rarity, boosterConfig.reveal)).map((c) => c.name);
  it("only uses known sounds", () => {
    for (const r of [0, 0.5, 1]) for (const n of names(r)) expect(SOUND_NAMES).toContain(n);
  });
  it("is mild for common cards and huge for the rarest", () => {
    expect(names(0)).not.toContain("reveal_boom");
    expect(names(0)).not.toContain("reveal_legendary");
    expect(names(1)).toContain("reveal_boom");
    expect(names(1)).toContain("reveal_legendary");
  });
  it("lands the burst when the card is edge-on and the charge ends there", () => {
    const plan = makeRevealPlan(1, boosterConfig.reveal);
    const cues = revealCues(plan);
    expect(cues.find((c) => c.name === "reveal_burst")!.at).toBeCloseTo(plan.burstAt);
    const charge = cues.find((c) => c.name === "reveal_charge")!;
    expect(charge.endAt).toBe(true);
    expect(charge.at).toBeCloseTo(plan.burstAt);
  });
  it("chimes higher for rarer cards", () => {
    const rate = (r: number) => revealCues(makeRevealPlan(r, boosterConfig.reveal)).find((c) => c.name === "reveal_chime")!.rate!;
    expect(rate(1)).toBeGreaterThan(rate(0));
    expect(rate(0)).toBeCloseTo(1);
  });
});

describe("placeCue", () => {
  it("starts at the cue time normally", () => {
    expect(placeCue({ name: "pack_tear", at: 0.5 }, 0.6)).toEqual({ delay: 0.5, offset: 0 });
  });
  it("delays an end aligned sound that is shorter than the lead-up", () => {
    const p = placeCue({ name: "reveal_charge", at: 2, endAt: true }, 1.5);
    expect(p.delay).toBeCloseTo(0.5);
    expect(p.offset).toBe(0);
  });
  it("starts an end aligned sound part way in when it is longer than the lead-up", () => {
    const p = placeCue({ name: "reveal_charge", at: 1, endAt: true }, 1.9);
    expect(p.delay).toBe(0);
    expect(p.offset).toBeCloseTo(0.9);
  });
});
