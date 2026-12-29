import { describe, expect, it } from "vitest";
import { gifFrameSize, type GifFrameLimit } from "./boosterTextures";

const limit: GifFrameLimit = { coverWidth: 512, coverHeight: 768, maxPixels: 8_000_000 };

describe("gifFrameSize", () => {
  it("keeps the frames as they are when they are not bigger than the area they cover", () => {
    expect(gifFrameSize(300, 450, 30, limit)).toBeNull();
    expect(gifFrameSize(512, 768, 20, limit)).toBeNull();
  });

  it("shrinks frames that are bigger than the area they cover, keeping the shape", () => {
    const size = gifFrameSize(1024, 1536, 10, limit)!;
    expect(size).toEqual({ width: 512, height: 768 });
    const wide = gifFrameSize(1920, 1080, 5, limit)!;
    // covering 512x768 from a 16:9 picture needs the height to reach 768
    expect(wide.height).toBe(768);
    expect(wide.width).toBe(Math.round(1920 * (768 / 1080)));
  });

  it("shrinks long animations so all their frames stay within the memory budget", () => {
    const size = gifFrameSize(500, 500, 200, limit)!;
    expect(size.width).toBeLessThan(500);
    expect(size.width * size.height * 200).toBeLessThanOrEqual(limit.maxPixels * 1.02);
    expect(size.width).toBe(size.height);
  });

  it("copes with nonsense sizes", () => {
    expect(gifFrameSize(0, 100, 10, limit)).toBeNull();
    expect(gifFrameSize(100, 100, 0, limit)).toBeNull();
    expect(gifFrameSize(Number.NaN, 100, 10, limit)).toBeNull();
  });
});
