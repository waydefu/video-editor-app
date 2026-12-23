import { useEffect, useState } from "react";
import type { SourceAsset } from "../../shared/domain";
import { userErrorMessage } from "../user-error";

/** Wait before asking for a proxy so stepping through clips does not start a transcode for each. */
const PROXY_DELAY_MS = 200;

/** The small playable copy of a video (or a screen-sized photo). Asking for it again is cheap: it is cached on disk. */
export function useProxyUrl(asset: SourceAsset | undefined): { url?: string; error?: string } {
  const [result, setResult] = useState<{ key: string; url?: string; error?: string }>();
  const id = asset?.id;
  const variant = asset?.kind === "IMAGE" ? "IMAGE_PREVIEW" : "VIDEO_PROXY";
  const key = `${id}|${asset?.previewCacheKey}|${variant}`;
  useEffect(() => {
    if (!id) return;
    let active = true;
    let asked = false;
    let completed = false;
    const timer = window.setTimeout(() => {
      asked = true;
      window.sourceApp
        .ensurePreview(id, variant)
        .then((preview) => {
          completed = true;
          if (active) setResult({ key, url: preview.url });
        })
        .catch((reason: unknown) => {
          completed = true;
          if (active && !(reason instanceof Error && reason.name === "AbortError"))
            setResult({ key, error: userErrorMessage(reason) });
        });
    }, PROXY_DELAY_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (asked && !completed) void window.sourceApp.cancelPreview(id, variant);
    };
  }, [id, key, variant]);
  return result?.key === key ? result : {};
}

const thumbnails = new Map<string, Promise<string | undefined>>();

/** Thumbnail URL, remembered per file so a long timeline asks for each picture once. */
export function useThumbnailUrl(asset: SourceAsset | undefined): string | undefined {
  const [url, setUrl] = useState<{ key: string; url?: string }>();
  const id = asset?.id;
  const key = `${id}|${asset?.previewCacheKey}`;
  useEffect(() => {
    if (!id) return;
    let active = true;
    let request = thumbnails.get(key);
    if (!request) {
      request = window.sourceApp.ensurePreview(id, "THUMBNAIL").then(
        (preview) => preview.url,
        () => {
          thumbnails.delete(key);
          return undefined;
        },
      );
      thumbnails.set(key, request);
    }
    void request.then((value) => active && setUrl({ key, url: value }));
    return () => {
      active = false;
    };
  }, [id, key]);
  return url?.key === key ? url.url : undefined;
}
