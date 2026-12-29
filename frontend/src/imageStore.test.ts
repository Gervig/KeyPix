import { beforeEach, describe, expect, it } from "vitest";
import { clearRetainedImages, isImageRetained, retainedImageCount, retainImage, touchImage } from "./imageStore";

const loaded = (width = 10) => ({ complete: true, naturalWidth: width }) as unknown as HTMLImageElement;

describe("imageStore", () => {
  beforeEach(() => clearRetainedImages());

  it("remembers loaded images", () => {
    retainImage("a.png", loaded());
    expect(isImageRetained("a.png")).toBe(true);
    expect(isImageRetained("b.png")).toBe(false);
  });

  it("ignores images that did not load", () => {
    retainImage("broken.png", loaded(0));
    retainImage("pending.png", { complete: false, naturalWidth: 0 } as unknown as HTMLImageElement);
    expect(retainedImageCount()).toBe(0);
  });

  it("releases the oldest images once the cap is reached", () => {
    for (let i = 0; i < 2600; i += 1) retainImage(`img-${i}.png`, loaded());
    expect(retainedImageCount()).toBe(2500);
    expect(isImageRetained("img-0.png")).toBe(false);
    expect(isImageRetained("img-2599.png")).toBe(true);
  });

  it("touching an image protects it from eviction", () => {
    retainImage("keep.png", loaded());
    for (let i = 0; i < 2499; i += 1) retainImage(`img-${i}.png`, loaded());
    touchImage("keep.png");
    retainImage("new.png", loaded());
    expect(isImageRetained("keep.png")).toBe(true);
    expect(isImageRetained("img-0.png")).toBe(false);
  });
});
