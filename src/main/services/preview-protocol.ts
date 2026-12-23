import { createReadStream } from "node:fs";
import { parseHttpByteRange } from "./http-byte-range";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { protocol } from "electron";
import type { PreviewVariant } from "../../shared/domain";
import { PreviewCache } from "./preview-cache";
import type { ProjectStore } from "./project-store";
import path from "node:path";
import type { SubtitlePreviewService } from "./subtitle-preview";
import type { OutputHistoryStore } from "./output-history";
import type { AudioPreviewService } from "./audio-preview";
import type { PhotoSoundSource } from "./photo-sound";
import { clearAuthorizedSubtitleVideos, resolveSubtitleVideo } from "./standalone-subtitle-store";

const VARIANTS: Record<string, PreviewVariant> = {
  thumbnail: "THUMBNAIL",
  image_preview: "IMAGE_PREVIEW",
  video_proxy: "VIDEO_PROXY",
  video_clip_proxy: "VIDEO_CLIP_PROXY",
};

function mimeType(variant: PreviewVariant): string {
  return variant === "VIDEO_PROXY" || variant === "VIDEO_CLIP_PROXY" ? "video/mp4" : "image/jpeg";
}

function streamBody(filePath: string, start?: number, end?: number): BodyInit {
  return Readable.toWeb(createReadStream(filePath, { start, end })) as unknown as BodyInit;
}

function sourceMimeType(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case ".mp4":
    case ".m4v":
      return "video/mp4";
    case ".mov":
      return "video/quicktime";
    case ".webm":
      return "video/webm";
    case ".mkv":
      return "video/x-matroska";
    case ".mpeg":
    case ".mpg":
      return "video/mpeg";
    case ".wmv":
      return "video/x-ms-wmv";
    case ".avi":
      return "video/x-msvideo";
    default:
      return "application/octet-stream";
  }
}

function audioMimeType(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case ".mp3":
      return "audio/mpeg";
    case ".m4a":
    case ".aac":
      return "audio/mp4";
    case ".wav":
      return "audio/wav";
    case ".flac":
      return "audio/flac";
    default:
      return "application/octet-stream";
  }
}

export function registerPreviewProtocol(
  cache: PreviewCache,
  store: ProjectStore,
  photoSound?: PhotoSoundSource,
  subtitlePreviews?: SubtitlePreviewService,
  outputHistory?: OutputHistoryStore,
  audioPreviews?: AudioPreviewService,
): void {
  let activeContext = store.getProjectContext();
  store.subscribe(() => {
    // Reopening the same project ID also changes its runtime generation.
    if (!store.isCurrentProjectContext(activeContext)) {
      activeContext = store.getProjectContext();
      clearAuthorizedSubtitleVideos();
    }
  });
  const assertCurrent = (context: ReturnType<ProjectStore["getProjectContext"]>) => {
    if (!store.isCurrentProjectContext(context)) throw new Error("專案已切換，預覽已失效。");
  };
  // Cache URLs carry the expected asset version; never serve an updated file
  // under an older immutable URL. Check again after asynchronous resolution.
  const assertAssetVersion = (assetId: string, url: URL) => {
    const expected = url.searchParams.get("key");
    if (expected !== null && store.getAsset(assetId)?.previewCacheKey !== expected)
      throw new Error("來源已變更，預覽已失效。");
  };
  const cacheControl = (url: URL) =>
    url.searchParams.has("key") ? "private, max-age=31536000, immutable" : "private, no-store";
  protocol.handle("preview-media", async (request) => {
    const context = store.getProjectContext();
    try {
      const url = new URL(request.url);
      if (url.hostname === "audio-preview" && audioPreviews) {
        const cacheKey = url.pathname.split("/").filter(Boolean)[0] ?? "";
        const filePath = await audioPreviews.resolveExisting(cacheKey);
        const fileStat = await stat(filePath);
        assertCurrent(context);
        const range = parseHttpByteRange(request.headers.get("range"), fileStat.size);
        const headers = { "Accept-Ranges": "bytes", "Content-Type": "audio/mp4", "Cache-Control": "private, no-store" };
        if (range)
          return new Response(streamBody(filePath, range.start, range.end), {
            status: 206,
            headers: {
              ...headers,
              "Content-Range": `bytes ${range.start}-${range.end}/${fileStat.size}`,
              "Content-Length": String(range.end - range.start + 1),
            },
          });
        return new Response(streamBody(filePath), { headers: { ...headers, "Content-Length": String(fileStat.size) } });
      }
      if (url.hostname === "output" && outputHistory) {
        const jobId = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "");
        const output = await outputHistory.get(jobId);
        const fileStat = await stat(output.outputPath);
        const range = parseHttpByteRange(request.headers.get("range"), fileStat.size);
        const baseHeaders = {
          "Accept-Ranges": "bytes",
          "Content-Type": "video/mp4",
          "Cache-Control": "private, no-store",
        };
        if (range)
          return new Response(streamBody(output.outputPath, range.start, range.end), {
            status: 206,
            headers: {
              ...baseHeaders,
              "Content-Range": `bytes ${range.start}-${range.end}/${fileStat.size}`,
              "Content-Length": String(range.end - range.start + 1),
            },
          });
        return new Response(streamBody(output.outputPath), {
          headers: { ...baseHeaders, "Content-Length": String(fileStat.size) },
        });
      }
      if (url.hostname === "publish-thumbnail") {
        const candidateId = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "");
        const candidate = store.getProject().aiPublishAssets?.thumbnails.find((item) => item.id === candidateId);
        const filePath = candidate?.outputPath;
        const extension = filePath ? path.extname(filePath).toLowerCase() : "";
        if (!filePath || ![".jpg", ".jpeg", ".png"].includes(extension))
          return new Response("Not found", { status: 404 });
        const fileStat = await stat(filePath);
        assertCurrent(context);
        if (!fileStat.isFile() || fileStat.size <= 0) return new Response("Not found", { status: 404 });
        return new Response(streamBody(filePath), {
          headers: {
            "Content-Length": String(fileStat.size),
            "Content-Type": extension === ".png" ? "image/png" : "image/jpeg",
            "Cache-Control": "private, no-store",
          },
        });
      }
      if (url.hostname === "intro-thumbnail") {
        const parts = url.pathname.split("/").filter(Boolean);
        const assetId = parts[0] ?? "";
        const thumbnailKey = parts[1] ?? "";
        assertAssetVersion(assetId, url);
        const filePath = await cache.resolveIntroThumbnailExisting(assetId, thumbnailKey);
        const fileStat = await stat(filePath);
        assertCurrent(context);
        assertAssetVersion(assetId, url);
        return new Response(streamBody(filePath), {
          headers: {
            "Content-Length": String(fileStat.size),
            "Content-Type": "image/jpeg",
            "Cache-Control": cacheControl(url),
          },
        });
      }
      const isPhotoSound = url.hostname === "asset" && url.pathname === "/dunes-shutter.mp3";
      const photoSoundPath = isPhotoSound ? (await photoSound?.find())?.path : undefined;
      if (photoSoundPath) {
        const fileStat = await stat(photoSoundPath);
        // The user may choose another sound at any time, behind the same address.
        const headers = {
          "Accept-Ranges": "bytes",
          "Content-Type": audioMimeType(photoSoundPath),
          "Cache-Control": "private, no-store",
        };
        const range = parseHttpByteRange(request.headers.get("range"), fileStat.size);
        if (range)
          return new Response(streamBody(photoSoundPath, range.start, range.end), {
            status: 206,
            headers: {
              ...headers,
              "Content-Range": `bytes ${range.start}-${range.end}/${fileStat.size}`,
              "Content-Length": String(range.end - range.start + 1),
            },
          });
        return new Response(streamBody(photoSoundPath), {
          headers: { ...headers, "Content-Length": String(fileStat.size) },
        });
      }
      if (url.hostname === "bgm") {
        const trackId = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "");
        const track = store.getProject().bgmTracks.find((item) => item.id === trackId);
        if (!track?.sourcePath || track.resolutionStatus === "NEEDS_LOCAL_FILE")
          return new Response("Not found", { status: 404 });
        const fileStat = await stat(track.sourcePath);
        assertCurrent(context);
        if (!fileStat.isFile() || fileStat.size <= 0) return new Response("Not found", { status: 404 });
        const range = parseHttpByteRange(request.headers.get("range"), fileStat.size);
        const headers = {
          "Accept-Ranges": "bytes",
          "Content-Type": audioMimeType(track.sourcePath),
          "Cache-Control": "private, no-store",
        };
        if (range)
          return new Response(streamBody(track.sourcePath, range.start, range.end), {
            status: 206,
            headers: {
              ...headers,
              "Content-Range": `bytes ${range.start}-${range.end}/${fileStat.size}`,
              "Content-Length": String(range.end - range.start + 1),
            },
          });
        return new Response(streamBody(track.sourcePath), {
          headers: { ...headers, "Content-Length": String(fileStat.size) },
        });
      }
      if (url.hostname === "subtitle" && subtitlePreviews) {
        const cacheKey = url.pathname.split("/").filter(Boolean)[0];
        const filePath = await subtitlePreviews.resolveExisting(cacheKey ?? "");
        const fileStat = await stat(filePath);
        assertCurrent(context);
        const range = parseHttpByteRange(request.headers.get("range"), fileStat.size);
        if (range)
          return new Response(streamBody(filePath, range.start, range.end), {
            status: 206,
            headers: {
              "Accept-Ranges": "bytes",
              "Content-Range": `bytes ${range.start}-${range.end}/${fileStat.size}`,
              "Content-Length": String(range.end - range.start + 1),
              "Content-Type": "video/mp4",
              "Cache-Control": "private, max-age=31536000, immutable",
            },
          });
        return new Response(streamBody(filePath), {
          headers: {
            "Accept-Ranges": "bytes",
            "Content-Length": String(fileStat.size),
            "Content-Type": "video/mp4",
            "Cache-Control": "private, max-age=31536000, immutable",
          },
        });
      }
      const parts = url.pathname.split("/").filter(Boolean);
      const assetId = parts[0];
      const variant = Object.hasOwn(VARIANTS, parts[1]) ? VARIANTS[parts[1]] : undefined;
      if (url.hostname !== "cache" || !assetId || !variant) {
        return new Response("Not found", { status: 404 });
      }

      assertAssetVersion(assetId, url);
      const clipKey = parts[2];
      const filePath =
        variant === "VIDEO_CLIP_PROXY"
          ? await cache.resolveClipExisting(assetId, clipKey ?? "")
          : await cache.resolveExisting(assetId, variant);
      const fileStat = await stat(filePath);
      assertCurrent(context);
      assertAssetVersion(assetId, url);
      const range =
        variant === "VIDEO_PROXY" || variant === "VIDEO_CLIP_PROXY"
          ? parseHttpByteRange(request.headers.get("range"), fileStat.size)
          : undefined;
      if (range) {
        return new Response(streamBody(filePath, range.start, range.end), {
          status: 206,
          headers: {
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${range.start}-${range.end}/${fileStat.size}`,
            "Content-Length": String(range.end - range.start + 1),
            "Content-Type": mimeType(variant),
            "Cache-Control": cacheControl(url),
          },
        });
      }

      return new Response(streamBody(filePath), {
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Length": String(fileStat.size),
          "Content-Type": mimeType(variant),
          "Cache-Control": cacheControl(url),
        },
      });
    } catch (error) {
      return new Response(error instanceof Error ? error.message : "Preview unavailable", { status: 404 });
    }
  });

  protocol.handle("source-media", async (request) => {
    const context = store.getProjectContext();
    try {
      const url = new URL(request.url);
      const assetId = url.pathname.split("/").filter(Boolean)[0];
      if (url.hostname === "subtitle" && assetId && /^[a-f0-9]{64}$/i.test(assetId)) {
        const videoPath = resolveSubtitleVideo(assetId);
        if (!videoPath) return new Response("Not found", { status: 404 });
        const file = await stat(videoPath);
        assertCurrent(context);
        if (!file.isFile() || file.size <= 0) return new Response("Not found", { status: 404 });
        const range = parseHttpByteRange(request.headers.get("range"), file.size);
        const headers = {
          "Accept-Ranges": "bytes",
          "Content-Type": sourceMimeType(videoPath),
          "Cache-Control": "private, no-store",
        };
        return range
          ? new Response(streamBody(videoPath, range.start, range.end), {
              status: 206,
              headers: {
                ...headers,
                "Content-Range": `bytes ${range.start}-${range.end}/${file.size}`,
                "Content-Length": String(range.end - range.start + 1),
              },
            })
          : new Response(streamBody(videoPath), { headers: { ...headers, "Content-Length": String(file.size) } });
      }
      if (url.hostname !== "asset" || !assetId || !/^[a-f0-9]{64}$/i.test(assetId))
        return new Response("Not found", { status: 404 });
      const asset = store.getAsset(assetId);
      if (!asset || asset.kind !== "VIDEO" || asset.sourcePolicy !== "READ_ONLY")
        return new Response("Not found", { status: 404 });
      assertAssetVersion(assetId, url);
      const fileStat = await stat(asset.sourcePath);
      assertCurrent(context);
      assertAssetVersion(assetId, url);
      if (!fileStat.isFile()) return new Response("Source unavailable", { status: 404 });
      const range = parseHttpByteRange(request.headers.get("range"), fileStat.size);
      const baseHeaders = {
        "Accept-Ranges": "bytes",
        "Content-Type": sourceMimeType(asset.sourcePath),
        "Cache-Control": "private, no-store",
      };
      if (range) {
        return new Response(streamBody(asset.sourcePath, range.start, range.end), {
          status: 206,
          headers: {
            ...baseHeaders,
            "Content-Range": `bytes ${range.start}-${range.end}/${fileStat.size}`,
            "Content-Length": String(range.end - range.start + 1),
          },
        });
      }
      return new Response(streamBody(asset.sourcePath), {
        headers: { ...baseHeaders, "Content-Length": String(fileStat.size) },
      });
    } catch {
      return new Response("Source unavailable", { status: 404 });
    }
  });
}
