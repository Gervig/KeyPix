import * as THREE from "three";
import type { BoosterPackOverlayConfig } from "./boosterConfig";
import type { PackSkinRequest } from "./boosterPacks";
import { API_BASE, decodeAnimatedGifFrames, isCanvasSafe, type DecodedGifFrame } from "./boosterTextures";

/**
 * Everything printed on a booster pack: the generated foil wrapper, and the artwork that fills the pack's window. The
 * artwork is, in this order: your own image file (`<imageFolder>/<imageName>.png|jpg|jpeg|webp|gif`), the artwork of a
 * card (context packs), or the generated wrapper itself.
 *
 * Textures are shared by everything that shows the same pack and are freed again once nothing uses them
 * (`PackSkin.release`), so the ring of packs does not pile up memory.
 */
export type PackSkin = {
  /** Fills the pack's window: the artwork, or the generated wrapper when there is none */
  windowMap: THREE.Texture;
  /** The generated wrapper, for the rest of the pack */
  wrapperMap: THREE.Texture;
  /** True when the window shows artwork (your image or a card) instead of the wrapper */
  hasArt: boolean;
  /** Advances animated GIF artwork */
  update: (deltaMs: number) => void;
  release: () => void;
};

export type PackSkinQuality = "carousel" | "stage";

const EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif"];
const ART_SIZE: Record<PackSkinQuality, { w: number; h: number }> = {
  carousel: { w: 512, h: 768 },
  stage: { w: 1024, h: 1536 },
};
/** The overlay and the wrapper are laid out on this grid, and scaled to the texture size */
const GRID_W = 512;
const GRID_H = 768;

// ---- small helpers ---------------------------------------------------------------------------------------------

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [214, 242, 93];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Writes one line of centred text that shrinks (and finally gets an ellipsis) to fit `maxWidth`. */
function fitLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  font: (size: number) => string,
  startSize: number,
  minSize: number,
): void {
  let size = startSize;
  ctx.font = font(size);
  while (size > minSize && ctx.measureText(text).width > maxWidth) {
    size -= 1;
    ctx.font = font(size);
  }
  let shown = text;
  while (shown.length > 2 && ctx.measureText(shown).width > maxWidth) shown = `${shown.slice(0, -2).trimEnd()}…`;
  ctx.fillText(shown, x, y);
}

const TITLE_FONT = (size: number) => `700 ${size}px "Space Grotesk", sans-serif`;
const SUBTITLE_FONT = (size: number) => `500 ${size}px "DM Mono", monospace`;

// ---- the generated wrapper --------------------------------------------------------------------------------------

function drawWrapper(ctx: CanvasRenderingContext2D, title: string, subtitle: string, accent: string): void {
  const bg = ctx.createLinearGradient(0, 0, GRID_W, GRID_H);
  bg.addColorStop(0, "#101310");
  bg.addColorStop(0.5, "#1b211a");
  bg.addColorStop(1, "#0d0f0d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, GRID_W, GRID_H);

  ctx.strokeStyle = rgba(accent, 0.14);
  ctx.lineWidth = 6;
  for (let i = -GRID_H; i < 1280; i += 36) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + GRID_H, GRID_H);
    ctx.stroke();
  }

  ctx.fillStyle = "#252c23";
  ctx.fillRect(0, 0, GRID_W, 54);
  ctx.fillRect(0, 714, GRID_W, 54);

  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  for (let x = 8; x < GRID_W; x += 14) {
    ctx.beginPath();
    ctx.moveTo(x, 6);
    ctx.lineTo(x, 48);
    ctx.moveTo(x, 720);
    ctx.lineTo(x, 762);
    ctx.stroke();
  }

  ctx.save();
  ctx.translate(256, 360);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = "#111411";
  ctx.strokeStyle = accent;
  ctx.lineWidth = 8;
  ctx.fillRect(-105, -105, 210, 210);
  ctx.strokeRect(-105, -105, 210, 210);
  ctx.restore();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = accent;
  ctx.font = TITLE_FONT(84);
  ctx.fillText("K", 256, 355);

  ctx.fillStyle = "#e9e8e5";
  if (title) fitLine(ctx, title, 256, 535, 420, TITLE_FONT, 32, 14);

  ctx.fillStyle = accent;
  if (subtitle) fitLine(ctx, subtitle, 256, 575, 420, SUBTITLE_FONT, 16, 9);
}

function createWrapperTexture(title: string, subtitle: string, accent: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = GRID_W;
  canvas.height = GRID_H;
  const ctx = canvas.getContext("2d")!;
  drawWrapper(ctx, title, subtitle, accent);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// ---- artwork -----------------------------------------------------------------------------------------------------

/** Draws the logo / title / subtitle over artwork (on the 512x768 grid, scaled to the canvas). */
function drawOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  o: BoosterPackOverlayConfig,
  title: string,
  subtitle: string,
  accent: string,
): void {
  if (!o.logo && !(o.title && title) && !(o.subtitle && subtitle)) return;
  const k = width / GRID_W;
  ctx.save();
  ctx.scale(k, k);
  if (o.shadow) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
    ctx.shadowBlur = 10;
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (o.logo) {
    ctx.save();
    ctx.translate(256, 360);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = "rgba(17, 20, 17, 0.55)";
    ctx.strokeStyle = accent;
    ctx.lineWidth = 8;
    ctx.fillRect(-105, -105, 210, 210);
    ctx.strokeRect(-105, -105, 210, 210);
    ctx.restore();
    ctx.fillStyle = accent;
    ctx.font = TITLE_FONT(84);
    ctx.fillText("K", 256, 355);
  }
  if (o.title && title) {
    ctx.fillStyle = "#e9e8e5";
    fitLine(ctx, title, 256, 535, 420, TITLE_FONT, 32, 14);
  }
  if (o.subtitle && subtitle) {
    ctx.fillStyle = accent;
    fitLine(ctx, subtitle, 256, 575, 420, SUBTITLE_FONT, 16, 9);
  }
  ctx.restore();
}

function probeImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    // A missing file makes the dev server answer with index.html, which fails to decode as an image.
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

type FoundFile = { url: string; ext: string; img: HTMLImageElement };
const fileCache = new Map<string, Promise<FoundFile | null>>();

/** Looks for `<fileBase>.png|jpg|jpeg|webp|gif`. Answers are remembered for the visit (reload to pick up a new file). */
function findArtFile(fileBase: string): Promise<FoundFile | null> {
  let found = fileCache.get(fileBase);
  if (!found) {
    found = (async () => {
      for (const ext of EXTENSIONS) {
        const url = `${fileBase}.${ext}`;
        const img = await probeImage(url);
        if (img) return { url, ext, img };
      }
      return null;
    })();
    fileCache.set(fileBase, found);
  }
  return found;
}

/**
 * Loads a card image so it can be drawn on a canvas that is later used as a texture. Images from other websites often
 * come without CORS headers, which would taint the canvas; those are loaded again through the backend's thumbnail
 * endpoint, which is same-origin.
 */
function loadCanvasSafeImage(url: string): Promise<HTMLImageElement | null> {
  const load = (src: string) =>
    new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(isCanvasSafe(img) ? img : null);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  return load(url).then((direct) => {
    if (direct || !/^https?:\/\//i.test(url)) return direct;
    return load(`${API_BASE}/api/v1/images/thumb?url=${encodeURIComponent(url)}&size=512`);
  });
}

type ArtValue = { texture: THREE.CanvasTexture; update: (deltaMs: number) => void; dispose: () => void };

async function createArt(req: PackSkinRequest, quality: PackSkinQuality): Promise<ArtValue | null> {
  let source: HTMLImageElement | null = null;
  let gifUrl: string | null = null;
  if (req.fileBase) {
    const file = await findArtFile(req.fileBase);
    if (file) {
      source = file.img;
      if (file.ext === "gif") gifUrl = file.url;
    }
  }
  if (!source && req.cardImageUrl) source = await loadCanvasSafeImage(req.cardImageUrl);
  if (!source) return null;

  const { w, h } = ART_SIZE[quality];
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const drawCover = (image: CanvasImageSource, sw: number, sh: number) => {
    const scale = Math.max(w / sw, h / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(image, (w - dw) / 2, (h - dh) / 2, dw, dh);
    drawOverlay(ctx, w, req.overlay, req.title, req.subtitle, req.accent);
  };

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  drawCover(source, source.naturalWidth || source.width, source.naturalHeight || source.height);
  texture.needsUpdate = true;

  let frames: DecodedGifFrame[] | null = gifUrl ? await decodeAnimatedGifFrames(gifUrl) : null;
  let frameIndex = 0;
  let frameElapsed = 0;
  if (frames) {
    drawCover(frames[0].bitmap, frames[0].bitmap.width, frames[0].bitmap.height);
    texture.needsUpdate = true;
  }

  return {
    texture,
    update: (deltaMs: number) => {
      if (!frames) return;
      frameElapsed += deltaMs;
      if (frameElapsed < frames[frameIndex].durationMs) return;
      frameElapsed %= frames[frameIndex].durationMs;
      frameIndex = (frameIndex + 1) % frames.length;
      const f = frames[frameIndex];
      drawCover(f.bitmap, f.bitmap.width, f.bitmap.height);
      texture.needsUpdate = true;
    },
    dispose: () => {
      frames?.forEach((f) => f.bitmap.close());
      frames = null;
      texture.dispose();
    },
  };
}

// ---- shared, reference counted textures ---------------------------------------------------------------------------

type Entry<T> = { promise: Promise<T>; refs: number; timer: number | null };

/** A texture nobody uses any more is kept this long, so going back to a screen that just showed it does not load it again */
const LINGER_MS = 8000;

function lease<T>(
  cache: Map<string, Entry<T>>,
  key: string,
  create: () => Promise<T>,
  dispose: (value: T) => void,
): Promise<{ value: T; release: () => void }> {
  let entry = cache.get(key);
  if (!entry) {
    entry = { promise: create(), refs: 0, timer: null };
    cache.set(key, entry);
  }
  entry.refs += 1;
  if (entry.timer !== null) {
    window.clearTimeout(entry.timer);
    entry.timer = null;
  }
  const mine = entry;
  return mine.promise.then((value) => {
    let released = false;
    return {
      value,
      release: () => {
        if (released) return;
        released = true;
        mine.refs -= 1;
        if (mine.refs > 0) return;
        mine.timer = window.setTimeout(() => {
          mine.timer = null;
          if (mine.refs > 0) return;
          if (cache.get(key) === mine) cache.delete(key);
          dispose(value);
        }, LINGER_MS);
      },
    };
  });
}

const artCache = new Map<string, Entry<ArtValue | null>>();
const wrapperCache = new Map<string, Entry<THREE.CanvasTexture>>();

/**
 * The textures of one pack. Always resolves (the generated wrapper is the fallback). The caller must `release()` the
 * skin when the pack is gone, also when it was disposed before the skin arrived.
 */
export async function acquirePackSkin(req: PackSkinRequest, quality: PackSkinQuality): Promise<PackSkin> {
  const artKey = JSON.stringify([req.fileBase, req.cardImageUrl, req.title, req.subtitle, req.accent, req.overlay, quality]);
  const wrapperKey = JSON.stringify([req.title, req.subtitle, req.accent]);
  const [art, wrapper] = await Promise.all([
    lease(artCache, artKey, () => createArt(req, quality), (v) => v?.dispose()),
    lease(wrapperCache, wrapperKey, async () => createWrapperTexture(req.title, req.subtitle, req.accent), (t) => t.dispose()),
  ]);
  return {
    windowMap: art.value ? art.value.texture : wrapper.value,
    wrapperMap: wrapper.value,
    hasArt: art.value !== null,
    update: (deltaMs) => art.value?.update(deltaMs),
    release: () => {
      art.release();
      wrapper.release();
    },
  };
}
