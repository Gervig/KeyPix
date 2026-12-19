/**
 * Anti button-mashing for Versus timed mode.
 *
 * Per guess only the reaction time and whether it was right are kept (never which button was pressed).
 * A blind masher alternating between the two common answers is right about 45-50% of the time, so a window that is
 * both very fast and no better than that is treated as mashing. Because "equal" is rare, missing it counts double,
 * which catches two-button mashers the moment a rare card appears.
 */
export type MashConfig = {
  minReactionMs: number; // inputs faster than this are not human and are ignored completely
  windowSize: number; // how many recent valid guesses are judged together
  fastAverageMs: number; // lockout needs an average reaction faster than this ...
  maxAccuracy: number; // ... and accuracy at or below this (0.5 = 4/8 or 5/10)
  lockoutMs: number;
};

export type MashSample = { dt: number; hits: number; misses: number };

export function isSubHuman(dt: number, config: MashConfig): boolean {
  return dt < config.minReactionMs;
}

export function sampleFor(dt: number, correct: boolean, answerWasEqual: boolean): MashSample {
  return { dt, hits: correct ? 1 : 0, misses: correct ? 0 : answerWasEqual ? 2 : 1 };
}

export function pushSample(window: MashSample[], sample: MashSample, config: MashConfig): MashSample[] {
  return [...window, sample].slice(-config.windowSize);
}

export function windowAccuracy(window: MashSample[]): number {
  const hits = window.reduce((sum, sample) => sum + sample.hits, 0);
  const misses = window.reduce((sum, sample) => sum + sample.misses, 0);
  return hits + misses === 0 ? 1 : hits / (hits + misses);
}

export function shouldLockOut(window: MashSample[], config: MashConfig): boolean {
  if (window.length < config.windowSize) return false;
  const average = window.reduce((sum, sample) => sum + sample.dt, 0) / window.length;
  return average < config.fastAverageMs && windowAccuracy(window) <= config.maxAccuracy;
}
