import { memo, useEffect, useMemo, useState, type CSSProperties } from "react";
import { API } from "./boardApi";
import { isImageRetained, retainImage, touchImage } from "./imageStore";

export type ImageCrop = { x: number; y: number; width: number; height: number };
export type ImageResult = {
  image_url: string;
  thumbnail_url?: string;
  title?: string;
  crop?: ImageCrop;
  manual?: boolean;
};

export const assetUrl = (url?: string | null) =>
  url && url.startsWith("/") ? `${API}${url}` : url || undefined;

/** Grids show hundreds of cards at once, so they use a small server-made copy instead of the full-size file. */
export const GRID_THUMB_SIZE = 384;

/**
 * Where to load a grid picture from. `thumb` is the small square copy (cut around `focus`, like object-position),
 * `original` is the file itself and is the fallback if the copy cannot be made. Animated images become a still in the
 * grid; the card's own window still plays them.
 *
 * `cors` asks for a copy that is fetched in CORS mode (it has its own browser cache entry), so the loaded element can also
 * be used as a WebGL texture. The extra query parameter is ignored by the server.
 * `animated` keeps GIFs and animated WebPs moving as a small animated WebP (otherwise they become a still).
 */
export function gridImageSource(url?: string | null, size = GRID_THUMB_SIZE, focus?: { x: number; y: number }, cors = false, animated = false): { thumb?: string; original?: string } {
  if (!url) return {};
  const original = assetUrl(url);
  if (!/^https?:\/\//i.test(url) && !url.startsWith("/uploads/")) return { original };
  const fx = focus ? `&fx=${Math.min(1, Math.max(0, focus.x)).toFixed(3)}&fy=${Math.min(1, Math.max(0, focus.y)).toFixed(3)}` : "";
  return { thumb: `${API}/api/v1/images/thumb?url=${encodeURIComponent(url)}&size=${size}${fx}${cors ? "&cors=1" : ""}${animated ? "&anim=1" : ""}`, original };
}

/**
 * Download and decode a card picture ahead of time and hand it to the image store, so the card shows it the moment it is
 * drawn (used for cards hidden in the fog). It asks for exactly what `ThumbImage` will ask for, so it is the same cache entry.
 */
export function preloadThumb(url?: string | null, cors = false, animated = false): void {
  const { thumb, original } = gridImageSource(url, GRID_THUMB_SIZE, undefined, cors, animated);
  const load = (source: string, crossOrigin: boolean, fallback?: string) => {
    if (isImageRetained(source)) return;
    const image = new Image();
    if (crossOrigin) image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onload = () => { retainImage(source, image); image.decode?.().catch(() => undefined); };
    image.onerror = () => { if (fallback) load(fallback, false); };
    image.src = source;
  };
  if (thumb) load(thumb, cors, original);
  else if (original) load(original, false);
}

export const ThumbImage = memo(function ThumbImage({ url, className, alt = "", style, originalStyle, focus, size, draggable, cors, animated }: {
  url?: string | null;
  className: string;
  alt?: string;
  /** Style while the small copy is shown */
  style?: CSSProperties;
  /** Style if the full-size file had to be used instead (it is not cut around the focus point) */
  originalStyle?: CSSProperties;
  focus?: { x: number; y: number };
  size?: number;
  draggable?: boolean;
  /** Load the small copy so it can be read by WebGL (3D view) */
  cors?: boolean;
  /** Keep animated pictures moving (small animated copy) */
  animated?: boolean;
}) {
  const fx = focus?.x, fy = focus?.y;
  const { thumb, original } = useMemo(() => gridImageSource(url, size, fx === undefined || fy === undefined ? undefined : { x: fx, y: fy }, cors, animated), [url, size, fx, fy, cors, animated]);
  const [useOriginal, setUseOriginal] = useState(false);
  useEffect(() => setUseOriginal(false), [thumb, original]);
  const showThumb = Boolean(thumb) && !useOriginal;
  const source = showThumb ? thumb : original;
  if (!source) return null;
  return <RemoteImage source={source} alt={alt} className={className} style={showThumb ? style : originalStyle ?? style} draggable={draggable} crossOrigin={showThumb && cors ? "anonymous" : undefined} onError={showThumb ? () => setUseOriginal(true) : undefined} />;
});

export const RemoteImage = memo(function RemoteImage({
  source,
  alt,
  className,
  style,
  onLoad,
  onError,
  onDimensions,
  eager,
  draggable,
  crossOrigin,
}: {
  source: string;
  alt: string;
  className: string;
  style?: CSSProperties;
  onLoad?: (naturalWidth: number, naturalHeight: number) => void;
  onError?: () => void;
  onDimensions?: (naturalWidth: number, naturalHeight: number) => void;
  /** Load straight away instead of waiting until the image is close to the screen. */
  eager?: boolean;
  draggable?: boolean;
  crossOrigin?: "anonymous";
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [source]);
  // Seen before: it loads from the browser's memory, so do not hold it back; everything else only loads near the screen.
  const known = isImageRetained(source);
  useEffect(() => { if (known) touchImage(source); }, [known, source]);
  if (failed) {
    return <div className={`${className} image-fallback`} role="img" aria-label="Image unavailable">
      Image unavailable
    </div>;
  }
  return <img
    className={className}
    src={source}
    decoding="async"
    crossOrigin={crossOrigin}
    loading={eager || known ? "eager" : "lazy"}
    alt={alt}
    draggable={draggable}
    style={style}
    onLoad={(event) => {
      const image = event.currentTarget;
      retainImage(source, image);
      onLoad?.(image.naturalWidth, image.naturalHeight);
      onDimensions?.(image.naturalWidth, image.naturalHeight);
    }}
    onError={onError || (() => setFailed(true))}
  />;
});
