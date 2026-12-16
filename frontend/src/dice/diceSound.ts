let context: AudioContext | null = null;
let muted = false;
try { muted = sessionStorage.getItem("keypix-dice-muted") === "1"; } catch { /* optional */ }

export const isDiceMuted = () => muted;
export function setDiceMuted(value: boolean) {
  muted = value;
  try { sessionStorage.setItem("keypix-dice-muted", value ? "1" : "0"); } catch { /* optional */ }
}

function audio(): AudioContext | null {
  try {
    const AudioContextClass = window.AudioContext
      || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return null;
    context = context ?? new AudioContextClass();
    if (context.state === "suspended") void context.resume();
    return context;
  } catch {
    return null;
  }
}

/** Synthesized dice rattle: bursts of band-passed noise that thin out, then two low thunks. */
export function playDiceRoll(durationMs = 1100) {
  if (muted) return;
  const ctx = audio();
  if (!ctx) return;
  const now = ctx.currentTime;
  const total = durationMs / 1000;
  const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.08), ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let index = 0; index < data.length; index += 1) data[index] = Math.random() * 2 - 1;

  let time = 0;
  let gap = 0.035;
  while (time < total * 0.85) {
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1200 + Math.random() * 2200;
    filter.Q.value = 1.4;
    const gain = ctx.createGain();
    const loudness = (0.16 + Math.random() * 0.12) * (1 - time / total * 0.6);
    const length = 0.018 + Math.random() * 0.03;
    gain.gain.setValueAtTime(loudness, now + time);
    gain.gain.exponentialRampToValueAtTime(0.001, now + time + length);
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(now + time);
    source.stop(now + time + length + 0.01);
    time += gap * (0.6 + Math.random() * 0.8);
    gap *= 1.09; // clatter thins out as the die settles
  }
  [total * 0.9, total].forEach((at, index) => {
    const oscillator = ctx.createOscillator();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(index ? 95 : 130, now + at);
    oscillator.frequency.exponentialRampToValueAtTime(60, now + at + 0.09);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(index ? 0.22 : 0.16, now + at);
    gain.gain.exponentialRampToValueAtTime(0.001, now + at + 0.11);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(now + at);
    oscillator.stop(now + at + 0.12);
  });
}
