import type { BoosterSoundConfig } from "./boosterConfig";
import { OPEN_TIMELINE } from "./boosterPoses";
import type { RevealPlan } from "./boosterRevealPlan";

/** Every sound the booster simulator can play, with what it is for (also documented in public/sounds/custom/README.md). */
export const SOUND_NAMES = [
  "pack_appear",
  "pack_crinkle",
  "pack_tear",
  "cards_slide",
  "pack_drop",
  "stack_land",
  "card_next",
  "card_prev",
  "lineup_fan",
  "card_inspect",
  "card_release",
  "final_glow",
  "hover_shimmer",
  "reveal_charge",
  "reveal_flip",
  "reveal_burst",
  "reveal_boom",
  "reveal_sparkle",
  "reveal_legendary",
  "reveal_chime",
] as const;

export type SoundName = (typeof SOUND_NAMES)[number];

/** Candidate URLs for a sound, best first: the user's files in every extension, then the generated default. */
export function soundUrls(name: string, cfg: Pick<BoosterSoundConfig, "customFolder" | "fallbackFolder" | "extensions">): string[] {
  const trim = (folder: string) => folder.replace(/\/+$/, "");
  return [
    ...cfg.extensions.map((ext) => `${trim(cfg.customFolder)}/${name}.${ext.replace(/^\./, "")}`),
    `${trim(cfg.fallbackFolder)}/${name}.wav`,
  ];
}

export type SoundCue = {
  name: SoundName;
  /** seconds after the effect starts */
  at: number;
  gain?: number;
  rate?: number;
  /** the sound should END at `at` instead of starting there */
  endAt?: boolean;
};

/** Cues of the scripted pack opening, in seconds after the rip starts. */
export function ripCues(): SoundCue[] {
  const T = OPEN_TIMELINE;
  return [
    { name: "pack_crinkle", at: 0 },
    { name: "pack_tear", at: T.tear },
    { name: "cards_slide", at: T.rise },
    { name: "pack_drop", at: T.drop },
    { name: "stack_land", at: T.fly + T.flyDur },
  ].sort((a, b) => a.at - b.at) as SoundCue[];
}

/** Cues of the final card's reveal, in seconds after the reveal starts. Louder and longer for the rarer cards. */
export function revealCues(plan: RevealPlan): SoundCue[] {
  const i = plan.intensity;
  const cues: SoundCue[] = [
    { name: "reveal_charge", at: plan.burstAt, endAt: true, gain: 0.5 + 0.5 * i },
    { name: "reveal_flip", at: plan.charge, gain: 0.8 },
    { name: "reveal_burst", at: plan.burstAt, gain: 0.45 + 0.55 * i },
  ];
  if (i >= 0.6) cues.push({ name: "reveal_boom", at: plan.burstAt, gain: 0.5 + 0.5 * i });
  if (i >= 0.35) cues.push({ name: "reveal_sparkle", at: plan.burstAt + 0.05, gain: 0.5 + 0.5 * i });
  if (plan.secondBurst) cues.push({ name: "reveal_legendary", at: plan.burstAt + 0.25, gain: 0.9 });
  // The rarer the card, the higher the chime rings (up to 9 semitones).
  cues.push({ name: "reveal_chime", at: plan.charge + plan.flip, gain: 0.6, rate: Math.pow(2, (plan.rarity * 9) / 12) });
  return cues.sort((a, b) => a.at - b.at);
}

/**
 * Where a cue starts, given the length of its sound: either the cue's own time, or (for `endAt`) so that the sound ends there.
 * A sound longer than the lead-up is started part way in, so its peak still lands on time.
 */
export function placeCue(cue: SoundCue, duration: number): { delay: number; offset: number } {
  if (!cue.endAt) return { delay: cue.at, offset: 0 };
  if (duration > cue.at) return { delay: 0, offset: duration - cue.at };
  return { delay: cue.at - duration, offset: 0 };
}
