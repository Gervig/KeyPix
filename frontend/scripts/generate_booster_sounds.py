"""Generates the built-in booster pack sound effects into frontend/public/sounds/default/.

Run from the repo root:  py frontend/scripts/generate_booster_sounds.py   (needs numpy and scipy)
Your own sounds go in frontend/public/sounds/custom/ (git-ignored) and override these by file name.
"""
import os
import wave

import numpy as np
from scipy import signal

SR = 32000
RNG = np.random.default_rng(7)
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "sounds", "default")


def t_axis(sec):
    return np.arange(int(SR * sec)) / SR


def noise(sec):
    return RNG.uniform(-1, 1, int(SR * sec))


def bp(x, lo, hi, order=2):
    hi = min(hi, SR / 2 - 100)
    return signal.sosfilt(signal.butter(order, [lo, hi], "band", fs=SR, output="sos"), x)


def lp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, "low", fs=SR, output="sos"), x)


def hp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, "high", fs=SR, output="sos"), x)


def swept_noise(sec, f0, f1, q=1.2):
    """Noise through a band-pass whose centre glides from f0 to f1 (exponentially)."""
    n = int(SR * sec)
    x = noise(sec)
    out = np.zeros(n)
    block = 256
    freqs = np.geomspace(f0, f1, n // block + 1)
    state = None
    for i in range(0, n, block):
        f = freqs[i // block]
        sos = signal.butter(2, [f / (1 + 1 / q), min(f * (1 + 1 / q), SR / 2 - 100)], "band", fs=SR, output="sos")
        if state is None:
            state = np.zeros((sos.shape[0], 2))
        y, state = signal.sosfilt(sos, x[i:i + block], zi=state)
        out[i:i + block] = y
    return out


def bell(sec, peak=0.5, power=2.0):
    t = np.linspace(0, 1, int(SR * sec))
    e = np.sin(np.pi * np.clip(t / (2 * peak) if peak < 0.5 else t, 0, 1)) if False else None
    up = np.clip(t / peak, 0, 1) ** power
    down = np.clip((1 - t) / (1 - peak), 0, 1) ** power
    return np.where(t < peak, up, down)


def decay(sec, tau, attack=0.002):
    t = t_axis(sec)
    return np.minimum(t / max(attack, 1e-4), 1) * np.exp(-t / tau)


def sine(freq, sec, phase=0.0):
    f = np.broadcast_to(freq, (int(SR * sec),)) if np.isscalar(freq) else freq
    return np.sin(2 * np.pi * np.cumsum(f) / SR + phase)


def sweep(f0, f1, sec):
    return sine(np.geomspace(f0, f1, int(SR * sec)), sec)


def crackle(sec, rate0, rate1, tau=0.006):
    """Random clicks whose density glides from rate0 to rate1 per second (paper / foil crinkle)."""
    n = int(SR * sec)
    rate = np.linspace(rate0, rate1, n)
    hits = RNG.random(n) < rate / SR
    amp = RNG.uniform(0.3, 1.0, n) * hits
    kernel = np.exp(-np.arange(int(SR * tau * 6)) / (SR * tau))
    return np.convolve(amp * RNG.choice([-1, 1], n), kernel)[:n]


def reverb(x, sec=0.9, wet=0.3, tail=0.6):
    n = int(SR * sec)
    ir = RNG.normal(0, 1, n) * np.exp(-np.arange(n) / (SR * sec / 5))
    ir = lp(ir, 5000)
    y = signal.fftconvolve(x, ir)[: len(x) + int(SR * tail)]
    y /= np.max(np.abs(y)) + 1e-9
    x = np.pad(x, (0, len(y) - len(x)))
    return x * (1 - wet) + y * np.max(np.abs(x)) * wet * 1.6


def mix(*parts):
    n = max(len(p) for p, _ in parts)
    out = np.zeros(n)
    for p, g in parts:
        out[: len(p)] += p * g
    return out


def at(x, start, total=None):
    pad = np.zeros(int(SR * start))
    y = np.concatenate([pad, x])
    return np.pad(y, (0, max(0, int(SR * total) - len(y)))) if total else y


def finish(x, peak=0.9, fade=0.004, edge_in=0.0005):
    x = x - np.mean(x)
    x = x / (np.max(np.abs(x)) + 1e-9) * peak
    n = int(SR * fade)
    x[-n:] *= np.linspace(1, 0, n)
    m = max(1, int(SR * edge_in))
    x[:m] *= np.linspace(0, 1, m)
    return x


def save(name, x):
    os.makedirs(OUT, exist_ok=True)
    pcm = (np.clip(x, -1, 1) * 32767).astype("<i2")
    with wave.open(os.path.join(OUT, name + ".wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(f"{name:18s} {len(x) / SR:4.2f}s")


def flick(sec=0.16, f0=1500, f1=5000):
    return swept_noise(sec, f0, f1, q=0.9) * bell(sec, 0.35, 1.6) + crackle(sec, 400, 100, 0.003) * 0.5


# ---- the pack ----
def pack_crinkle():
    s = 0.5
    c = hp(crackle(s, 40, 160), 1200) * np.linspace(0.35, 1, int(SR * s)) ** 1.5
    hiss = bp(noise(s), 3000, 9000) * np.linspace(0.05, 0.3, int(SR * s))
    tension = sweep(80, 140, s) * np.linspace(0.02, 0.12, int(SR * s))
    return finish(mix((c, 1), (hiss, 0.6), (tension, 1)))


def pack_tear():
    s = 0.6
    rip = hp(crackle(s, 900, 220, 0.004), 700) * decay(s, 0.22, 0.001)
    body = bp(noise(s), 1500, 8000) * decay(s, 0.16, 0.001)
    thump = sweep(160, 55, s) * decay(s, 0.07, 0.001)
    zing = hp(noise(0.25), 6000) * decay(0.25, 0.06, 0.001)
    return finish(mix((rip, 1), (body, 0.9), (thump, 0.8), (zing, 0.35)))


def cards_slide():
    s = 0.75
    w = swept_noise(s, 700, 2800, q=0.8) * bell(s, 0.5, 1.8)
    flutter = hp(crackle(s, 30, 90, 0.004), 1500) * bell(s, 0.5, 1.2)
    return finish(mix((w, 1), (flutter, 0.5)), 0.8)


def pack_drop():
    s = 0.65
    w = swept_noise(s, 3000, 300, q=0.7) * decay(s, 0.3, 0.01)
    low = sweep(220, 70, s) * decay(s, 0.25, 0.01)
    return finish(mix((w, 1), (low, 0.35)), 0.8)


def stack_land():
    s = 0.32
    thud = sweep(130, 55, s) * decay(s, 0.07, 0.001)
    pat = lp(noise(s), 3500) * decay(s, 0.02, 0.0005)
    paper = hp(crackle(s, 250, 30, 0.004), 1500) * decay(s, 0.1, 0.001)
    return finish(mix((thud, 1), (pat, 0.7), (paper, 0.3)), 0.85)


# ---- browsing ----
def card_next():
    return finish(flick(0.17, 1500, 5200), 0.7)


def card_prev():
    return finish(flick(0.17, 4200, 1300), 0.65)


def lineup_fan():
    s = 0.85
    parts = [(at(flick(0.17, 1400 + 250 * i, 5000), 0.05 + 0.07 * i), 0.8) for i in range(5)]
    under = swept_noise(s, 500, 2200, q=0.7) * bell(s, 0.4, 1.8)
    return finish(mix(*parts, (under, 0.7)), 0.8)


def card_inspect():
    s = 0.22
    tone = sweep(520, 840, s) * decay(s, 0.06, 0.002)
    click = hp(noise(0.03), 2500) * decay(0.03, 0.008, 0.0003)
    return finish(mix((tone, 0.7), (click, 0.5)), 0.6)


def card_release():
    s = 0.22
    tone = sweep(800, 480, s) * decay(s, 0.06, 0.002)
    click = hp(noise(0.03), 2500) * decay(0.03, 0.008, 0.0003)
    return finish(mix((tone, 0.6), (click, 0.4)), 0.55)


def pack_appear():
    s = 0.45
    tone = sweep(300, 620, s) * bell(s, 0.4, 2) * 0.5
    sw = swept_noise(s, 800, 3000, q=0.8) * bell(s, 0.4, 2)
    return finish(mix((tone, 0.5), (sw, 0.8)), 0.55)


# ---- the final card ----
def final_glow():
    """A seamless 2 s loop: a soft low pad with a slow pulse and a faint shimmer (all periodic in 2 s)."""
    s = 2.0
    t = t_axis(s)
    pad = sum(a * np.sin(2 * np.pi * f * t + p) for f, a, p in
              [(110, 1, 0), (110.5, 0.6, 1.1), (165, 0.5, 2), (220, 0.45, 0.4), (330.5, 0.25, 1.7), (440, 0.12, 0.2)])
    pulse = 0.78 + 0.22 * np.sin(2 * np.pi * 1.0 * t - 1.0)
    spec = np.zeros(len(t) // 2 + 1, dtype=complex)
    f = np.fft.rfftfreq(len(t), 1 / SR)
    band = (f > 2500) & (f < 7000)
    spec[band] = np.exp(1j * RNG.uniform(0, 2 * np.pi, band.sum()))
    shimmer = np.fft.irfft(spec, len(t))
    shimmer = shimmer / np.max(np.abs(shimmer)) * (0.5 + 0.5 * np.sin(2 * np.pi * 2.0 * t + 0.5)) ** 2
    x = pad * pulse + shimmer * 0.5
    x = x / np.max(np.abs(x)) * 0.5
    return x  # no fade: it has to loop


def hover_shimmer():
    s = 0.7
    parts = []
    for i, f in enumerate([880, 1320, 1760, 2640]):
        parts.append((at(sine(f, 0.6) * decay(0.6, 0.18, 0.004), 0.06 * i), 0.5))
    return finish(reverb(mix(*parts), 0.6, 0.35, 0.3), 0.5)


# ---- the reveal ----
def reveal_charge():
    s = 1.9
    n = int(SR * s)
    u = np.linspace(0, 1, n)
    tone = sine(np.geomspace(110, 1600, n), s) + 0.5 * sine(np.geomspace(220, 3200, n), s)
    trem = 0.6 + 0.4 * np.sin(2 * np.pi * np.cumsum(6 + 26 * u ** 2) / SR)
    wind = hp(noise(s), 1000) * u ** 2
    x = (tone * trem * 0.5 + wind * 0.9) * u ** 2.2
    return finish(x, 0.85, 0.01)


def reveal_flip():
    s = 0.65
    n = int(SR * s)
    f = np.concatenate([np.geomspace(500, 3200, n // 2), np.geomspace(3200, 700, n - n // 2)])
    x = noise(s)
    out = np.zeros(n)
    state = None
    for i in range(0, n, 256):
        sos = signal.butter(2, [f[i] * 0.7, min(f[i] * 1.4, SR / 2 - 100)], "band", fs=SR, output="sos")
        if state is None:
            state = np.zeros((sos.shape[0], 2))
        y, state = signal.sosfilt(sos, x[i:i + 256], zi=state)
        out[i:i + 256] = y
    return finish(out * bell(s, 0.5, 1.5), 0.75)


def reveal_burst():
    s = 1.5
    crack = lp(hp(noise(s), 200), 9000) * decay(s, 0.09, 0.0008)
    body = swept_noise(s, 6000, 400, q=0.6) * decay(s, 0.3, 0.001)
    thump = sweep(120, 42, s) * decay(s, 0.22, 0.001)
    air = hp(noise(s), 5000) * decay(s, 0.5, 0.004)
    return finish(reverb(mix((crack, 0.9), (body, 0.8), (thump, 0.9), (air, 0.25)), 0.8, 0.25, 0.2), 0.95, 0.03)


def reveal_boom():
    s = 1.8
    sub = (sweep(70, 32, s) + 0.5 * sweep(140, 64, s)) * decay(s, 0.55, 0.003)
    rumble = lp(noise(s), 160) * decay(s, 0.6, 0.01)
    return finish(np.tanh(2.0 * mix((sub, 1), (rumble, 0.8))), 0.95, 0.04)


def reveal_sparkle():
    s = 1.8
    x = np.zeros(int(SR * s))
    for _ in range(46):
        start = RNG.exponential(0.45)
        if start > s - 0.3:
            continue
        f = RNG.uniform(2200, 9000)
        ping = sine(f, 0.4) * decay(0.4, RNG.uniform(0.05, 0.16), 0.0015) * RNG.uniform(0.3, 1.0)
        i = int(SR * start)
        x[i:i + len(ping)] += ping[: len(x) - i]
    return finish(reverb(x, 0.9, 0.3, 0.2), 0.6, 0.05)


def reveal_legendary():
    s = 3.2
    t = t_axis(s)
    env = np.minimum(t / 0.5, 1) ** 2 * np.exp(-np.maximum(t - 0.9, 0) / 0.9)
    vib = 1 + 0.004 * np.sin(2 * np.pi * 5.2 * t)
    x = np.zeros_like(t)
    for f, g in [(220, 1), (330, 0.8), (440, 0.8), (554.4, 0.6), (659.3, 0.55), (880, 0.35)]:
        for det in (-1.5, 0, 1.5):
            for h, hg in ((1, 1), (2, 0.4), (3, 0.2)):
                x += g * hg * np.sin(2 * np.pi * (f * h + det) * vib * t)
    x *= env
    rise = hp(noise(s), 4000) * env * 0.05
    return finish(reverb(x + rise, 1.4, 0.35, 0.3), 0.8, 0.08)


def reveal_chime():
    s = 1.3
    t = t_axis(s)
    x = sum(a * np.sin(2 * np.pi * 880 * r * t) * np.exp(-t / d)
            for r, a, d in [(1, 1, 0.5), (2.76, 0.5, 0.25), (5.4, 0.25, 0.12), (0.5, 0.4, 0.6)])
    x = x * np.minimum(t / 0.002, 1)
    return finish(reverb(x, 0.8, 0.2, 0.2), 0.7, 0.03)


SOUNDS = [pack_crinkle, pack_tear, cards_slide, pack_drop, stack_land, card_next, card_prev, lineup_fan,
          card_inspect, card_release, pack_appear, final_glow, hover_shimmer, reveal_charge, reveal_flip,
          reveal_burst, reveal_boom, reveal_sparkle, reveal_legendary, reveal_chime]

if __name__ == "__main__":
    for make in SOUNDS:
        save(make.__name__, make())
