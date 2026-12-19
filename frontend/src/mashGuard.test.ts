import { describe, expect, it } from "vitest";
import { isSubHuman, pushSample, sampleFor, shouldLockOut, windowAccuracy, type MashConfig, type MashSample } from "./mashGuard";

const config: MashConfig = { minReactionMs: 190, windowSize: 8, fastAverageMs: 400, maxAccuracy: 0.5, lockoutMs: 1800 };

function fill(samples: Array<[number, boolean, boolean?]>): MashSample[] {
  return samples.reduce<MashSample[]>((window, [dt, correct, equal]) => pushSample(window, sampleFor(dt, correct, equal ?? false), config), []);
}

describe("mash guard", () => {
  it("treats inputs faster than a human can react as not counting", () => {
    expect(isSubHuman(120, config)).toBe(true);
    expect(isSubHuman(189, config)).toBe(true);
    expect(isSubHuman(190, config)).toBe(false);
  });

  it("keeps only the last windowSize guesses", () => {
    const window = fill(Array.from({ length: 12 }, (_, index) => [200 + index, true] as [number, boolean]));
    expect(window).toHaveLength(8);
    expect(window[0].dt).toBe(204);
  });

  it("locks out fast guessing that is no better than a blind mash (4 of 8)", () => {
    const window = fill([[250, true], [250, false], [250, true], [250, false], [250, true], [250, false], [250, true], [250, false]]);
    expect(shouldLockOut(window, config)).toBe(true);
  });

  it("does not lock out fast and accurate play (5 of 8 or better)", () => {
    const window = fill([[250, true], [250, true], [250, true], [250, true], [250, true], [250, false], [250, false], [250, false]]);
    expect(shouldLockOut(window, config)).toBe(false);
  });

  it("never locks out slow mistakes, however inaccurate", () => {
    const window = fill(Array.from({ length: 8 }, () => [900, false] as [number, boolean]));
    expect(shouldLockOut(window, config)).toBe(false);
  });

  it("needs a full window before judging", () => {
    const window = fill(Array.from({ length: 7 }, () => [220, false] as [number, boolean]));
    expect(shouldLockOut(window, config)).toBe(false);
  });

  it("counts a missed equal pair as two misses", () => {
    // 5 of 8 correct is fine, but when one of the misses was an equal pair accuracy drops to 5/9 -> still above 0.5
    const fine = fill([[250, true], [250, true], [250, true], [250, true], [250, true], [250, false], [250, false], [250, false]]);
    expect(windowAccuracy(fine)).toBeCloseTo(5 / 8);
    const withEqualMiss = fill([[250, true], [250, true], [250, true], [250, true], [250, true], [250, false], [250, false], [250, false, true]]);
    expect(windowAccuracy(withEqualMiss)).toBeCloseTo(5 / 9);
    // two missed equal pairs push the same window to or below the threshold: 4 hits, 2+2 misses + 2 others
    const caught = fill([[250, true], [250, true], [250, true], [250, true], [250, false, true], [250, false, true], [250, false], [250, false]]);
    expect(windowAccuracy(caught)).toBeCloseTo(4 / 10);
    expect(shouldLockOut(caught, config)).toBe(true);
  });

  it("a hit on an equal pair is still one hit in the buffer", () => {
    expect(sampleFor(300, true, true)).toEqual({ dt: 300, hits: 1, misses: 0 });
  });
});
