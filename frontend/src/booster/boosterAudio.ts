import { boosterConfig } from "./boosterConfig";
import { placeCue, revealCues, ripCues, soundUrls, SOUND_NAMES, type SoundCue, type SoundName } from "./boosterSoundPlan";
import type { RevealPlan } from "./boosterRevealPlan";

/**
 * Sound effects for the booster simulator (WebAudio). Every sound is looked up by name: first the user's own file in
 * public/sounds/custom (git-ignored), then the generated default in public/sounds/default.
 */

const MUTE_KEY = "keypix.booster.muted";
const cfg = () => boosterConfig.sound;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = readMuted();
const decoded = new Map<string, Promise<AudioBuffer | null>>();
const listeners = new Set<() => void>();
let loop: { source: AudioBufferSourceNode; gain: GainNode; name: string } | null = null;

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  try {
    window.localStorage.setItem(MUTE_KEY, value ? "1" : "0");
  } catch {
    /* storage unavailable: the choice just lasts for this visit */
  }
  applyMaster();
  listeners.forEach((fn) => fn());
}

export function subscribeMuted(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function applyMaster() {
  if (master && ctx) master.gain.setTargetAtTime(muted || !cfg().enabled ? 0 : cfg().volume, ctx.currentTime, 0.02);
}

function audioContext(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  ctx = new Ctor();
  master = ctx.createGain();
  master.connect(ctx.destination);
  applyMaster();
  return ctx;
}

/** Downloads one candidate; null when it is missing (the dev server answers a missing file with index.html) or not audio. */
async function fetchOne(url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(url);
    if (!res.ok || (res.headers.get("content-type") ?? "").includes("text/html")) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

/** Decodes the first candidate that works. A custom file that cannot be decoded (a broken export, say) falls back to the default. */
function getBuffer(name: string): Promise<AudioBuffer | null> {
  let p = decoded.get(name);
  if (!p) {
    p = (async () => {
      const c = audioContext();
      if (!c) return null;
      for (const url of soundUrls(name, cfg())) {
        const bytes = await fetchOne(url);
        if (!bytes) continue;
        try {
          return await c.decodeAudioData(bytes);
        } catch {
          /* not audio: try the next one */
        }
      }
      return null;
    })();
    decoded.set(name, p);
  }
  return p;
}

/** Warms the browser cache with the default sounds; call when the simulator opens. Decoding waits for the first click or key press. */
export function preloadSounds(): void {
  if (!cfg().enabled) return;
  SOUND_NAMES.forEach((n) => void fetchOne(`${cfg().fallbackFolder.replace(/\/+$/, "")}/${n}.wav`));
}

/** Browsers only allow audio after a user gesture: the first one creates the context and decodes everything. */
export function installAudioUnlock(): () => void {
  const unlock = () => {
    const c = audioContext();
    if (!c) return;
    void c.resume();
    SOUND_NAMES.forEach((n) => void getBuffer(n));
  };
  const events = ["pointerdown", "keydown"] as const;
  events.forEach((e) => window.addEventListener(e, unlock, { once: true, passive: true }));
  return () => events.forEach((e) => window.removeEventListener(e, unlock));
}

type PlayOptions = { gain?: number; rate?: number; delay?: number; endAt?: boolean };

/** Plays a sound; with `endAt`, `delay` is the moment the sound should END (so the build-up peaks on time). */
export function play(name: SoundName, opts: PlayOptions = {}): void {
  if (!cfg().enabled || muted) return;
  const c = audioContext();
  if (!c || !master) return;
  if (c.state === "suspended") void c.resume();
  const t0 = c.currentTime;
  void getBuffer(name).then((buf) => {
    if (!buf || !ctx || !master || muted) return;
    const cue: SoundCue = { name, at: opts.delay ?? 0, endAt: opts.endAt };
    const rate = opts.rate ?? 1;
    const { delay, offset } = placeCue(cue, buf.duration / rate);
    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = (opts.gain ?? 1) * (cfg().gains[name] ?? 1);
    source.connect(g).connect(master);
    source.start(Math.max(ctx.currentTime, t0 + delay), offset * rate);
  });
}

export function playCue(cue: SoundCue): void {
  play(cue.name, { gain: cue.gain, rate: cue.rate, delay: cue.at, endAt: cue.endAt });
}

export function playRevealSounds(plan: RevealPlan): void {
  revealCues(plan).forEach(playCue);
}

export { ripCues };

/** Looping glow of the face-down final card; fades in, and out again with `stopLoop`. */
export function startLoop(name: SoundName, gain = 0.6): void {
  if (loop || !cfg().enabled || muted) return;
  const c = audioContext();
  if (!c || !master) return;
  if (c.state === "suspended") void c.resume();
  const entry = { source: null as unknown as AudioBufferSourceNode, gain: null as unknown as GainNode, name };
  loop = entry; // claimed right away so a quick start / stop does not leave a second copy running
  void getBuffer(name).then((buf) => {
    if (!buf || !ctx || !master || loop !== entry) return;
    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(gain * (cfg().gains[name] ?? 1), ctx.currentTime, 0.25);
    source.connect(g).connect(master);
    source.start();
    entry.source = source;
    entry.gain = g;
  });
}

export function stopLoop(fade = 0.3): void {
  const l = loop;
  loop = null;
  if (!l || !ctx || !l.source) return;
  l.gain.gain.cancelScheduledValues(ctx.currentTime);
  l.gain.gain.setTargetAtTime(0, ctx.currentTime, fade / 3);
  const src = l.source;
  window.setTimeout(() => {
    try {
      src.stop();
    } catch {
      /* already stopped */
    }
  }, fade * 1000 + 200);
}

export function isLooping(): boolean {
  return loop !== null;
}
