import * as THREE from "three";
import { boosterConfig } from "./boosterConfig";
import { decodeAnimatedGifFrames, type DecodedGifFrame } from "./boosterTextures";

export type PackArt = {
  texture: THREE.CanvasTexture;
  /** Advances animated GIFs; a no-op for still images */
  update: (deltaMs: number) => void;
};

const ART_WIDTH = 1024;
const ART_HEIGHT = 1536;
const EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif"];

let artPromise: Promise<PackArt | null> | null = null;
let activeArt: PackArt | null = null;

function probeImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    // A missing file makes the dev server answer with index.html, which fails to decode as an image.
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Looks for the user's own pack artwork (`booster_image.png|jpg|jpeg|webp|gif` in
 * `public/models/booster/images/`). Resolves to null when none exists so callers use the generated wrapper.
 */
export function loadPackArt(): Promise<PackArt | null> {
  if (artPromise) return artPromise;
  artPromise = (async () => {
    for (const ext of EXTENSIONS) {
      const url = `${boosterConfig.packImageBase}.${ext}`;
      const img = await probeImage(url);
      if (!img) continue;

      const canvas = document.createElement("canvas");
      canvas.width = ART_WIDTH;
      canvas.height = ART_HEIGHT;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;

      const drawCover = (source: CanvasImageSource, sw: number, sh: number) => {
        const scale = Math.max(ART_WIDTH / sw, ART_HEIGHT / sh);
        const dw = sw * scale;
        const dh = sh * scale;
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, ART_WIDTH, ART_HEIGHT);
        ctx.drawImage(source, (ART_WIDTH - dw) / 2, (ART_HEIGHT - dh) / 2, dw, dh);
        drawOverlay();
      };

      const drawOverlay = () => {
        const o = boosterConfig.packOverlay;
        if (!o.logo && !o.title && !o.subtitle) return;
        const k = ART_WIDTH / 512; // the overlay is laid out on the 512x768 wrapper grid
        ctx.save();
        ctx.scale(k, k);
        if (o.shadow) {
          ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
          ctx.shadowBlur = 10;
        }
        if (o.logo) {
          ctx.save();
          ctx.translate(256, 360);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = "rgba(17, 20, 17, 0.55)";
          ctx.strokeStyle = "#d6f25d";
          ctx.lineWidth = 8;
          ctx.fillRect(-105, -105, 210, 210);
          ctx.strokeRect(-105, -105, 210, 210);
          ctx.restore();
          ctx.fillStyle = "#d6f25d";
          ctx.font = '700 84px "Space Grotesk", sans-serif';
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("K", 256, 355);
        }
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (o.title) {
          ctx.fillStyle = "#e9e8e5";
          ctx.font = '700 32px "Space Grotesk", sans-serif';
          ctx.fillText("KEYPIX", 256, 535);
        }
        if (o.subtitle) {
          ctx.fillStyle = "#d6f25d";
          ctx.font = '500 16px "DM Mono", monospace';
          ctx.fillText("BOOSTER PACK · 5 CARDS", 256, 575);
        }
        ctx.restore();
      };

      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      drawCover(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
      texture.needsUpdate = true;

      let frames: DecodedGifFrame[] | null = null;
      if (ext === "gif") frames = await decodeAnimatedGifFrames(url);

      let frameIndex = 0;
      let frameElapsed = 0;
      if (frames) drawCover(frames[0].bitmap, frames[0].bitmap.width, frames[0].bitmap.height);
      texture.needsUpdate = true;

      activeArt = {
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
      };
      return activeArt;
    }
    return null;
  })();
  return artPromise;
}

/** Ticks the (possibly animated) custom pack artwork, if one was found. */
export function updatePackArt(deltaMs: number): void {
  activeArt?.update(deltaMs);
}
