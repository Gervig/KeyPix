import * as THREE from "three";
import type { BoosterCardData } from "./boosterConfig";

const CARD_WIDTH = 512;
const CARD_HEIGHT = 768;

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

export type DynamicCardTextureHandle = {
  texture: THREE.CanvasTexture;
  dispose: () => void;
};

/**
 * Renders a TCG card front onto an HTML5 Canvas and returns a live Three.js CanvasTexture.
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
  let imageFailed = false;
  let disposed = false;

  const draw = () => {
    if (disposed) return;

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

    const artSize = CARD_WIDTH - 76;
    const artX = 38;
    const artY = 118;

    ctx.save();
    roundRect(ctx, artX, artY, artSize, artSize, 10);
    ctx.clip();

    ctx.fillStyle = "#1b1e1b";
    ctx.fillRect(artX, artY, artSize, artSize);

    if (loadedImg && loadedImg.complete && loadedImg.naturalWidth > 0) {
      const iw = loadedImg.naturalWidth;
      const ih = loadedImg.naturalHeight;
      const side = Math.min(iw, ih);
      const sx = (iw - side) / 2;
      const sy = (ih - side) / 2;
      ctx.drawImage(loadedImg, sx, sy, side, side, artX, artY, artSize, artSize);
    } else {
      ctx.fillStyle = "#777e73";
      ctx.font = '500 18px "DM Mono", monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        imageFailed || !card.imageUrl ? "NO IMAGE" : "LOADING ART...",
        artX + artSize / 2,
        artY + artSize / 2,
      );
    }
    ctx.restore();

    ctx.strokeStyle = card.tierColor;
    ctx.lineWidth = 3;
    roundRect(ctx, artX, artY, artSize, artSize, 10);
    ctx.stroke();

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
    ctx.fillText(`T${card.tier}`, statsX + 26, badgeY + 24);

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

    texture.needsUpdate = true;
  };

  draw();

  if (card.imageUrl) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (disposed) return;
      loadedImg = img;
      draw();
    };
    img.onerror = () => {
      if (disposed) return;
      if (img.crossOrigin) {
        const fallbackImg = new Image();
        fallbackImg.onload = () => {
          if (disposed) return;
          loadedImg = fallbackImg;
          try {
            draw();
          } catch {
            loadedImg = null;
            imageFailed = true;
            draw();
          }
        };
        fallbackImg.onerror = () => {
          if (!disposed) {
            imageFailed = true;
            draw();
          }
        };
        fallbackImg.src = card.imageUrl!;
        return;
      }
      imageFailed = true;
      draw();
    };
    img.src = card.imageUrl;
  }

  return {
    texture,
    dispose: () => {
      disposed = true;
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
