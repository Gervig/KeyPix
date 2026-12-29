import { memo, useEffect, useState, type CSSProperties } from "react";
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

export const RemoteImage = memo(function RemoteImage({
  source,
  alt,
  className,
  style,
  onLoad,
  onError,
  onDimensions,
  eager,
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
    loading={eager || known ? "eager" : "lazy"}
    alt={alt}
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
