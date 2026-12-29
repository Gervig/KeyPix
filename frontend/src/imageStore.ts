/**
 * Keeps hold of images that have already been downloaded and decoded.
 *
 * Every page builds its own <img> elements, so moving between pages used to throw the decoded pictures away and the
 * browser had to decode them again. Holding on to the loaded elements keeps their decoded data available to the next
 * page that shows the same URL. It is only a hint to the browser, which may still drop the pixels when memory is tight,
 * so the count is capped (the oldest are released first).
 */
const MAX_RETAINED = 2500;
const retained = new Map<string, HTMLImageElement>();

/** True when this URL was loaded before and its element is still being held on to. */
export function isImageRetained(url: string): boolean {
  return retained.has(url);
}

/** Remember a loaded image; the most recently used ones are kept. */
export function retainImage(url: string, image: HTMLImageElement): void {
  if (!url || !image.complete || image.naturalWidth === 0) return;
  retained.delete(url); // re-insert so the newest entries are last
  retained.set(url, image);
  while (retained.size > MAX_RETAINED) {
    const oldest = retained.keys().next().value;
    if (oldest === undefined) break;
    retained.delete(oldest);
  }
}

/** Mark a URL as used again without touching its element (keeps it away from the front of the queue). */
export function touchImage(url: string): void {
  const image = retained.get(url);
  if (image) {
    retained.delete(url);
    retained.set(url, image);
  }
}

export function retainedImageCount(): number {
  return retained.size;
}

/** For tests. */
export function clearRetainedImages(): void {
  retained.clear();
}
