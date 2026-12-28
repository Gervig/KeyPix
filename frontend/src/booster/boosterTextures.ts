import * as THREE from "three";
import { tierLabel, type BoosterCardData } from "./boosterConfig";

const CARD_WIDTH = 512;
const CARD_HEIGHT = 768;

/** Artwork window on the card face, in canvas pixels (used to place the holo overlay). */
export const CARD_ART_RECT = { x: 38, y: 118, size: CARD_WIDTH - 76, canvasWidth: CARD_WIDTH, canvasHeight: CARD_HEIGHT };

let cachedBackTexture: THREE.CanvasTexture | null = null;

/**
 * Generates and caches a dark obsidian & neon-green (#d6f25d / #39ff14) placeholder card back texture.
 */
export function getCardBackTexture(): THREE.CanvasTexture {
  if (cachedBackTexture) return cachedBackTexture;

  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#111211";
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  ctx.strokeStyle = "#1d221c";
  ctx.lineWidth = 2;
  for (let i = -CARD_HEIGHT; i < CARD_WIDTH + CARD_HEIGHT; i += 28) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + CARD_HEIGHT, CARD_HEIGHT);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i + CARD_HEIGHT, 0);
    ctx.lineTo(i, CARD_HEIGHT);
    ctx.stroke();
  }

  const radial = ctx.createRadialGradient(
    CARD_WIDTH / 2,
    CARD_HEIGHT / 2,
    20,
    CARD_WIDTH / 2,
    CARD_HEIGHT / 2,
    260,
  );
  radial.addColorStop(0, "rgba(214, 242, 93, 0.22)");
  radial.addColorStop(0.6, "rgba(57, 255, 20, 0.06)");
  radial.addColorStop(1, "rgba(17, 18, 17, 0)");
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  ctx.strokeStyle = "#d6f25d";
  ctx.lineWidth = 10;
  roundRect(ctx, 22, 22, CARD_WIDTH - 44, CARD_HEIGHT - 44, 24);
  ctx.stroke();

  ctx.strokeStyle = "#394035";
  ctx.lineWidth = 3;
  roundRect(ctx, 38, 38, CARD_WIDTH - 76, CARD_HEIGHT - 76, 16);
  ctx.stroke();

  ctx.save();
  ctx.translate(CARD_WIDTH / 2, CARD_HEIGHT / 2);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = "#171917";
  ctx.strokeStyle = "#d6f25d";
  ctx.lineWidth = 6;
  ctx.fillRect(-86, -86, 172, 172);
  ctx.strokeRect(-86, -86, 172, 172);

  ctx.strokeStyle = "rgba(57, 255, 20, 0.45)";
  ctx.lineWidth = 3;
  ctx.strokeRect(-68, -68, 136, 136);
  ctx.restore();

  ctx.fillStyle = "#d6f25d";
  ctx.font = '700 68px "Space Grotesk", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("K", CARD_WIDTH / 2, CARD_HEIGHT / 2 - 6);

  ctx.fillStyle = "#858983";
  ctx.font = '500 18px "DM Mono", monospace';
  ctx.fillText("KEYPIX TCG", CARD_WIDTH / 2, CARD_HEIGHT / 2 + 165);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  cachedBackTexture = texture;
  return texture;
}

/**
 * An image loaded without CORS headers taints any canvas it is drawn on: the canvas still looks fine, but WebGL then
 * throws a SecurityError in texImage2D and the card front stays black. A canvas can never be un-tainted, so the
 * image is first drawn onto a throw-away 1x1 canvas and read back with getImageData. If that throws, the image is
 * unusable as a texture and must not touch the card canvas at all.
 */
export const API_BASE: string = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

export function isCanvasSafe(source: CanvasImageSource): boolean {
  try {
    const probe = document.createElement("canvas");
    probe.width = 1;
    probe.height = 1;
    const probeCtx = probe.getContext("2d");
    if (!probeCtx) return false;
    probeCtx.drawImage(source, 0, 0, 1, 1);
    probeCtx.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false; // SecurityError: tainted
  }
}

export type DynamicCardTextureHandle = {
  texture: THREE.CanvasTexture;
  /** Call inside requestAnimationFrame with delta milliseconds to advance animated GIF frames */
  update: (deltaMs: number) => void;
  dispose: () => void;
};

export type DecodedGifFrame = {
  bitmap: ImageBitmap;
  durationMs: number;
};

/** How big the frames of a GIF need to be kept: they are drawn covering an area of this size, and may take this much memory */
export type GifFrameLimit = {
  coverWidth: number;
  coverHeight: number;
  /** Pixels of all frames together (4 bytes each) */
  maxPixels: number;
};

/**
 * The size to keep the frames of a GIF at: smaller than the GIF itself when it is bigger than the area it covers, or when its
 * frames would take too much memory. Null means keep them as they are.
 */
export function gifFrameSize(
  width: number,
  height: number,
  frameCount: number,
  limit: GifFrameLimit,
): { width: number; height: number } | null {
  if (!(width > 0) || !(height > 0) || !(frameCount > 0)) return null;
  let k = Math.min(1, Math.max(limit.coverWidth / width, limit.coverHeight / height));
  const total = width * height * k * k * frameCount;
  if (total > limit.maxPixels) k *= Math.sqrt(limit.maxPixels / total);
  if (!(k < 0.999)) return null;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/**
 * Decodes all frames of an animated GIF using the browser's built-in WebCodecs ImageDecoder API.
 * Returns null if ImageDecoder is unsupported, CORS blocks fetch, or the GIF has <= 1 frame.
 * With a `limit` the frames are made smaller when the GIF is bigger than needed (see `gifFrameSize`).
 */
export async function decodeAnimatedGifFrames(url: string, limit?: GifFrameLimit): Promise<DecodedGifFrame[] | null> {
  const DecoderCtor = (globalThis as unknown as { ImageDecoder?: new (init: { data: BufferSource; type: string }) => {
    decode: (opts: { frameIndex: number }) => Promise<{ image: VideoFrame }>;
    tracks: { ready: Promise<void>; selectedTrack?: { frameCount: number } };
    close: () => void;
  } }).ImageDecoder;

  if (!DecoderCtor) return null;

  const frames: DecodedGifFrame[] = [];
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type") || "";
    const isGifUrl = /\.gif(\?|#|$)/i.test(url);
    if (!contentType.includes("gif") && !isGifUrl) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }

    const buffer = await response.arrayBuffer();
    const decoder = new DecoderCtor({ data: buffer, type: "image/gif" });
    await decoder.tracks.ready;

    const frameCount = decoder.tracks.selectedTrack?.frameCount ?? 0;
    if (frameCount <= 1) {
      decoder.close();
      return null;
    }

    try {
      for (let i = 0; i < frameCount; i += 1) {
        const { image } = await decoder.decode({ frameIndex: i });
        try {
          const durationMs = Math.max(20, Math.round((image.duration ?? 100_000) / 1000));
          const size = limit ? gifFrameSize(image.displayWidth, image.displayHeight, frameCount, limit) : null;
          const bitmap = size
            ? await createImageBitmap(image, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "medium" })
            : await createImageBitmap(image);
          frames.push({ bitmap, durationMs });
        } finally {
          image.close();
        }
      }
    } finally {
      decoder.close();
    }
    return frames.length > 1 ? frames : null;
  } catch {
    frames.forEach((f) => f.bitmap.close());
    return null;
  }
}

/**
 * Renders a TCG card front onto an HTML5 Canvas and returns a live Three.js CanvasTexture.
 * Supports both static images and frame-by-frame animated GIFs.
 */
export function createCardFrontTexture(card: BoosterCardData): DynamicCardTextureHandle {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d")!;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;

  let loadedImg: HTMLImageElement | null = null;
  let gifFrames: DecodedGifFrame[] | null = null;
  let currentFrameIndex = 0;
  let frameElapsedMs = 0;
  let imageFailed = false;
  let disposed = false;

  const artSize = CARD_WIDTH - 76;
  const artX = 38;
  const artY = 118;

  const drawArtworkSource = (source: CanvasImageSource, sw: number, sh: number) => {
    ctx.save();
    roundRect(ctx, artX, artY, artSize, artSize, 10);
    ctx.clip();

    ctx.fillStyle = "#1b1e1b";
    ctx.fillRect(artX, artY, artSize, artSize);

    const side = Math.min(sw, sh);
    const sx = (sw - side) / 2;
    const sy = (sh - side) / 2;
    ctx.drawImage(source, sx, sy, side, side, artX, artY, artSize, artSize);
    ctx.restore();

    // Belt and braces: if the card canvas somehow got tainted anyway, the texture upload would fail (black card).
    // Fall back to "no image" and repaint the whole card (frame, title, context, tier, points) without the artwork.
    if (!isCanvasSafe(canvas)) {
      loadedImg = null;
      gifFrames = null;
      imageFailed = true;
      throw new Error("tainted card canvas");
    }

    ctx.strokeStyle = card.tierColor;
    ctx.lineWidth = 3;
    roundRect(ctx, artX, artY, artSize, artSize, 10);
    ctx.stroke();
  };

  const draw = () => {
    if (disposed) return;
    try {
      paint();
    } catch {
      // The artwork could not be drawn safely: repaint without it, in the "unavailable" state.
      loadedImg = null;
      imageFailed = true;
      paint();
    }
    texture.needsUpdate = true;
  };

  const paint = () => {

    ctx.fillStyle = "#111211";
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

    const wash = ctx.createLinearGradient(0, 0, 0, CARD_HEIGHT);
    wash.addColorStop(0, withAlpha(card.tierColor, 0.22));
    wash.addColorStop(0.2, "rgba(23, 25, 23, 0.95)");
    wash.addColorStop(0.82, "rgba(23, 25, 23, 0.95)");
    wash.addColorStop(1, withAlpha(card.tierColor, 0.26));
    ctx.fillStyle = wash;
    ctx.fillRect(14, 14, CARD_WIDTH - 28, CARD_HEIGHT - 28);

    ctx.strokeStyle = card.tierColor;
    ctx.lineWidth = 12;
    roundRect(ctx, 16, 16, CARD_WIDTH - 32, CARD_HEIGHT - 32, 22);
    ctx.stroke();

    ctx.strokeStyle = "#d6f25d";
    ctx.lineWidth = 2;
    roundRect(ctx, 26, 26, CARD_WIDTH - 52, CARD_HEIGHT - 52, 16);
    ctx.stroke();

    const headerX = 38;
    const headerY = 38;
    const headerW = CARD_WIDTH - 76;
    const headerH = 66;

    ctx.fillStyle = "#171917";
    roundRect(ctx, headerX, headerY, headerW, headerH, 10);
    ctx.fill();
    ctx.strokeStyle = withAlpha(card.tierColor, 0.7);
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#e9e8e5";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    fitText(ctx, card.name, headerX + 16, headerY + headerH / 2 + 1, headerW - 32, 28, 16);

    if (gifFrames && gifFrames.length > 0) {
      const frame = gifFrames[currentFrameIndex % gifFrames.length];
      drawArtworkSource(frame.bitmap, frame.bitmap.width, frame.bitmap.height);
    } else if (loadedImg && loadedImg.complete && loadedImg.naturalWidth > 0) {
      drawArtworkSource(loadedImg, loadedImg.naturalWidth, loadedImg.naturalHeight);
    } else {
      ctx.save();
      roundRect(ctx, artX, artY, artSize, artSize, 10);
      ctx.clip();
      ctx.fillStyle = "#1b1e1b";
      ctx.fillRect(artX, artY, artSize, artSize);
      ctx.fillStyle = "#777e73";
      ctx.font = '500 18px "DM Mono", monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        imageFailed || !card.imageUrl ? "NO IMAGE" : "LOADING ART...",
        artX + artSize / 2,
        artY + artSize / 2,
      );
      ctx.restore();

      ctx.strokeStyle = card.tierColor;
      ctx.lineWidth = 3;
      roundRect(ctx, artX, artY, artSize, artSize, 10);
      ctx.stroke();
    }

    const statsX = 38;
    const statsY = artY + artSize + 14;
    const statsW = CARD_WIDTH - 76;
    const statsH = CARD_HEIGHT - statsY - 36;

    ctx.fillStyle = "#171917";
    roundRect(ctx, statsX, statsY, statsW, statsH, 10);
    ctx.fill();
    ctx.strokeStyle = "#30352e";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#969d92";
    ctx.font = '500 13px "DM Mono", monospace';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("CONTEXT", statsX + 16, statsY + 14);

    ctx.fillStyle = "#e9e8e5";
    ctx.textBaseline = "middle";
    const contextLabel = card.context || "General";
    fitText(ctx, contextLabel, statsX + 16, statsY + 50, statsW - 32, 22, 14);

    ctx.strokeStyle = "#30352e";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(statsX + 14, statsY + 78);
    ctx.lineTo(statsX + statsW - 14, statsY + 78);
    ctx.stroke();

    const badgeY = statsY + 92;
    const badgeH = 54;
    const halfW = (statsW - 44) / 2;

    ctx.fillStyle = withAlpha(card.tierColor, 0.16);
    roundRect(ctx, statsX + 14, badgeY, halfW, badgeH, 8);
    ctx.fill();
    ctx.strokeStyle = card.tierColor;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#969d92";
    ctx.font = '500 11px "DM Mono", monospace';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("TIER", statsX + 26, badgeY + 8);

    ctx.fillStyle = card.tierColor;
    ctx.font = '700 22px "DM Mono", monospace';
    ctx.fillText(tierLabel(card), statsX + 26, badgeY + 24);

    const ptsX = statsX + 14 + halfW + 16;
    ctx.fillStyle = "rgba(214, 242, 93, 0.12)";
    roundRect(ctx, ptsX, badgeY, halfW, badgeH, 8);
    ctx.fill();
    ctx.strokeStyle = "#d6f25d";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#969d92";
    ctx.font = '500 11px "DM Mono", monospace';
    ctx.fillText("POINTS", ptsX + 12, badgeY + 8);

    ctx.fillStyle = "#d6f25d";
    ctx.font = '700 22px "DM Mono", monospace';
    ctx.fillText(`${card.points} PTS`, ptsX + 12, badgeY + 24);
  };

  draw();

  if (card.imageUrl) {
    const loadStaticFallback = () => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      // Many image hosts send no CORS headers, which would taint the canvas. In that case the image is
      // loaded again through the backend's same-origin thumbnail endpoint, which is always canvas-safe.
      const loadViaProxy = () => {
        if (!/^https?:\/\//i.test(card.imageUrl!)) {
          imageFailed = true;
          draw();
          return;
        }
        const proxied = new Image();
        proxied.crossOrigin = "anonymous";
        proxied.onload = () => {
          if (disposed) return;
          if (isCanvasSafe(proxied)) loadedImg = proxied;
          else imageFailed = true;
          draw();
        };
        proxied.onerror = () => {
          if (disposed) return;
          imageFailed = true;
          draw();
        };
        proxied.src = `${API_BASE}/api/v1/images/thumb?url=${encodeURIComponent(card.imageUrl!)}&size=512`;
      };
      img.onload = () => {
        if (disposed) return;
        if (isCanvasSafe(img)) {
          loadedImg = img;
          draw();
        } else {
          loadViaProxy();
        }
      };
      img.onerror = () => {
        if (disposed) return;
        loadViaProxy();
      };
      img.src = card.imageUrl!;
    };

    decodeAnimatedGifFrames(card.imageUrl).then((frames) => {
      if (disposed) {
        frames?.forEach((f) => f.bitmap.close());
        return;
      }
      if (frames && frames.length > 1) {
        gifFrames = frames;
        currentFrameIndex = 0;
        frameElapsedMs = 0;
        draw();
      } else {
        loadStaticFallback();
      }
    });
  }

  return {
    texture,
    update: (deltaMs: number) => {
      if (disposed || !gifFrames || gifFrames.length <= 1) return;
      frameElapsedMs += deltaMs;
      const currentFrame = gifFrames[currentFrameIndex];
      if (frameElapsedMs >= currentFrame.durationMs) {
        frameElapsedMs %= currentFrame.durationMs;
        currentFrameIndex = (currentFrameIndex + 1) % gifFrames.length;
        const nextFrame = gifFrames[currentFrameIndex];
        drawArtworkSource(nextFrame.bitmap, nextFrame.bitmap.width, nextFrame.bitmap.height);
        texture.needsUpdate = true;
      }
    },
    dispose: () => {
      disposed = true;
      if (gifFrames) {
        gifFrames.forEach((f) => f.bitmap.close());
        gifFrames = null;
      }
      texture.dispose();
    },
  };
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  startSize: number,
  minSize: number,
) {
  let size = startSize;
  while (size > minSize) {
    ctx.font = `700 ${size}px "Space Grotesk", sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 1;
  }
  ctx.font = `700 ${size}px "Space Grotesk", sans-serif`;
  let display = text;
  while (display.length > 3 && ctx.measureText(display).width > maxWidth) {
    display = `${display.slice(0, -2)}…`;
  }
  ctx.fillText(display, x, y);
}

function withAlpha(rgbColor: string, alpha: number): string {
  const match = rgbColor.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (!match) return `rgba(214, 242, 93, ${alpha})`;
  return `rgba(${match[1]}, ${match[2]}, ${match[3]}, ${alpha})`;
}
