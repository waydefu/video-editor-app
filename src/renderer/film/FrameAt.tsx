import { useEffect, useRef } from "react";

/** One frame of a preview copy, so the picture shows exactly the moment a handle points at. */
export function FrameAt({ url, atMs, className }: { url?: string; atMs: number; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.currentTime = atMs / 1000;
  }, [atMs, url]);
  return url ? (
    <video
      ref={ref}
      className={className}
      src={url}
      muted
      playsInline
      preload="auto"
      onLoadedMetadata={(event) => {
        event.currentTarget.currentTime = atMs / 1000;
      }}
    />
  ) : null;
}
