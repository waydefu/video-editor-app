import { createHash } from "node:crypto";
import path from "node:path";
import type { SourceAsset, SubtitleCue } from "../../src/shared/domain";

/** Shared fixtures for the tests/bench harnesses (docs/quality/*). */
export function assetId(index: number): string {
  return createHash("sha256").update(`asset-${index}`).digest("hex");
}

export function makeAsset(index: number, dir: string): SourceAsset {
  const fileName = `clip-${String(index).padStart(6, "0")}.mp4`;
  return {
    id: assetId(index),
    sourcePath: path.join(dir, fileName),
    sourceIdentity: createHash("sha256").update(`identity-${index}`).digest("hex"),
    fileName,
    extension: ".mp4",
    kind: "VIDEO",
    sizeBytes: 250_000_000 + index,
    fileCreatedAt: "2026-01-01T00:00:00.000Z",
    fileModifiedAt: "2026-01-01T00:00:00.000Z",
    addedAt: "2026-01-01T00:00:00.000Z",
    addedOrder: index,
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewCacheKey: createHash("sha256").update(`preview-${index}`).digest("hex"),
    metadataState: "READY",
    mediaInfo: {
      width: 3840,
      height: 2160,
      durationMs: 60_000 + index,
      frameRate: "30000/1001",
      videoCodec: "hevc",
      pixelFormat: "yuv420p10le",
      colorRange: "tv",
      audioCodec: "aac",
      audioChannels: 2,
      audioChannelLayout: "stereo",
      audioSampleRate: 48_000,
      audioBitrate: 192_000,
      captureTime: "2026-01-01T00:00:00.000Z",
      rotationDegrees: 0,
      displayWidth: 3840,
      displayHeight: 2160,
      isPortrait: false,
    },
  };
}

export function makeCue(index: number): SubtitleCue {
  return {
    id: `cue-${index}`,
    startMs: index * 2_000,
    endMs: index * 2_000 + 1_800,
    text: `第 ${index} 句字幕：今天沿著海岸線散步，風景非常漂亮。`,
    timelineScope: "MAIN",
    origin: "AI_SPEECH",
    reviewStatus: "DRAFT",
  };
}
