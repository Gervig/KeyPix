import { useEffect, useState, type CSSProperties } from "react";
import { API } from "./boardApi";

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

export function RemoteImage({
  source,
  alt,
  className,
  style,
  onLoad,
  onError,
  onDimensions,
}: {
  source: string;
  alt: string;
  className: string;
  style?: CSSProperties;
  onLoad?: (naturalWidth: number, naturalHeight: number) => void;
  onError?: () => void;
  onDimensions?: (naturalWidth: number, naturalHeight: number) => void;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [source]);
  if (failed) {
    return <div className={`${className} image-fallback`} role="img" aria-label="Image unavailable">
      Image unavailable
    </div>;
  }
  return <img
    className={className}
    src={source}
    decoding="async"
    alt={alt}
    style={style}
    onLoad={(event) => {
      const image = event.currentTarget;
      onLoad?.(image.naturalWidth, image.naturalHeight);
      onDimensions?.(image.naturalWidth, image.naturalHeight);
    }}
    onError={onError || (() => setFailed(true))}
  />;
}
