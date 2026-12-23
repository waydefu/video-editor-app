import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  DEFAULT_BGM_VOLUME_PERCENT,
  DEFAULT_IMAGE_DURATION_MS,
  DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS,
  DEFAULT_INTRO_TARGET_DURATION_MS,
  DEFAULT_SOURCE_AUDIO_VOLUME_PERCENT,
  DEFAULT_MAIN_START_CUE_SETTINGS,
  DEFAULT_ZOOM_ENHANCEMENT_PRESET,
  DUNES_SHUTTER_EFFECT_ID,
  DUNES_SHUTTER_EFFECT_SHA256,
  INTRO_MAX_SEGMENT_MS,
  INTRO_MAX_SEGMENTS,
  INTRO_EDIT_MIN_SEGMENT_MS,
  INTRO_MIN_SEGMENT_MS,
  MANIFEST_SCHEMA_VERSION,
  MAX_MIX_VOLUME_PERCENT,
  MAX_PHOTO_SOUND_DELAY_MS,
  PREVIEWER_VERSION,
  type AiPublishAssets,
  type AiStoryContext,
  type AudioTrackGates,
  type BgmTrack,
  type ImageDurationUpdateResult,
  type IntroAnalysisResult,
  type IntroSuggestion,
  type InsertionAudioScope,
  type InsertionAudioSettings,
  type MainExclusionRange,
  type MainStartCueSettings,
  type MainExclusionRangeUpdateResult,
  type MediaInsertion,
  type MusicSuggestionResult,
  type PlacementRequest,
  type PreviewRange,
  type PreviewRangeUpdateResult,
  type ProjectChangeSection,
  type ProjectChangedEvent,
  type ProjectColorSettings,
  type NewProjectResult,
  type ProjectFileResult,
  type ProjectFileState,
  type ProjectHistoryState,
  type ProjectManifest,
  type RemovedBgmTrack,
  type RemovedIntroSegment,
  type ClipCopyResult,
  type RemovedMainAsset,
  type ShortsFraming,
  type SortMode,
  type SourceAsset,
  type SubtitleCue,
  type SubtitleTimelineScope,
  type TransitionDurationSec,
  type VolumeSegment,
  type WatermarkSettings,
  type ZoomEnhancementPreset,
  type ZoomSegment,
  type ZoomSegmentUpdateResult,
} from "../../shared/domain";
import {
  clipMainExclusionRanges,
  clipVolumeSegments,
  clipZoomSegments,
  retainedRangesForAsset,
  imageDurationMs,
  normalizeMainExclusionRanges,
  validateBgmTrack,
  validateImageDurationMs,
  validateMediaInsertion,
  validatePercent,
  validateSubtitleCues,
  validateVolumeSegments,
  validateZoomSegments,
} from "../../shared/editing-rules";
import { sortAssets } from "../../shared/sorting";
import { DEFAULT_PROJECT_COLOR_SETTINGS, normalizeProjectColorSettings } from "../../shared/color-presets";
import { balanceIntroSegments, normalizeIntroSegmentMaxDuration } from "../../shared/intro-duration";
import { buildTimelinePlan, isTooShortForTransition } from "../../shared/timeline-plan";
import { syncSubtitlesToTimeline, type MovedSource } from "../../shared/subtitle-timeline-sync";
import { projectSubtitleSnapshotToken } from "../../shared/subtitle-snapshot-token";
export { projectSubtitleSnapshotToken } from "../../shared/subtitle-snapshot-token";
import { isValidYoutubeChapterSet, youtubeTextLength } from "../../shared/publish-rules";
import { normalizeShortsFraming } from "../../shared/shorts-framing";
import { DEFAULT_WATERMARK_SETTINGS, normalizeWatermarkSettings } from "../../shared/watermark";
import { finalizePartialOutput } from "./atomic-output";
import { isFileVersion, sameFileContent, sameFileVersion } from "./file-version";
import { hasOutdatedPhotoInfo } from "./photo-decoder";
import { isLocalAbsolutePath } from "../../shared/local-path";
import { assertOutputPathNotProtected, protectedProjectPaths } from "./protected-output-path";
import { shareUnchanged } from "./structural-share";
import {
  defaultInsertionAudioSettings,
  normalizeAudioTrackGates,
  normalizeInsertionAudioSettings,
  normalizePhotoSoundDelayMs,
} from "../../shared/insertion-audio-plan";

function clone<T>(value: T): T {
  return structuredClone(value);
}

async function readTextIfExists(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function defaultPhotoSoundEffect(): ProjectManifest["photoSoundEffect"] {
  return {
    id: DUNES_SHUTTER_EFFECT_ID,
    displayName: "沙丘前案相機快門（Camera Shutter Click）",
    sourceProject: "草漯沙丘地質公園 YT長片",
    sourceUrl: "https://pixabay.com/sound-effects/technology-camera-shutter-click-14671/",
    licenseUrl: "https://pixabay.com/service/license-summary/",
    sha256: DUNES_SHUTTER_EFFECT_SHA256,
    volumePercent: 70,
  };
}

const clipsWithOwnMusic = (project: ProjectManifest) => [
  ...project.mediaInsertions,
  ...project.introSegments,
  ...project.recentIntroRemovals.map((record) => record.segment),
];

/** Gives a song that is added again back to the clips that used it, unless they got other music meanwhile. */
function restoreBgmUses(project: ProjectManifest, track: BgmTrack): number {
  const same = (item: RemovedBgmTrack) =>
    item.sizeBytes === track.sizeBytes && item.fileName.toLowerCase() === track.fileName.toLowerCase();
  const usedBy = new Set((project.recentBgmRemovals ?? []).filter(same).flatMap((item) => item.usedByInstanceIds));
  if (!usedBy.size) return 0;
  project.recentBgmRemovals = project.recentBgmRemovals!.filter((item) => !same(item));
  let count = 0;
  for (const clip of clipsWithOwnMusic(project)) {
    if (!usedBy.has(clip.id) || !clip.insertionAudio || clip.insertionAudio.bgmTrackId) continue;
    clip.insertionAudio = { ...clip.insertionAudio, bgmTrackId: track.id };
    count += 1;
  }
  return count;
}

function defaultAiStoryContext(): AiStoryContext {
  return { topic: "", locations: [], people: [], storySummary: "", audiencePromise: "", subtitleLanguage: "zh" };
}

function normalizeTextList(value: unknown): string[] {
  return Array.isArray(value)
    ? [
        ...new Set(
          value
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      ].slice(0, 50)
    : [];
}

function normalizeAiStoryContext(value: unknown): AiStoryContext {
  const input = value && typeof value === "object" ? (value as Partial<AiStoryContext>) : {};
  const text = (item: unknown, maximum: number) => (typeof item === "string" ? item.trim().slice(0, maximum) : "");
  const language = text(input.subtitleLanguage, 12) || "zh";
  if (!/^[a-zA-Z-]{2,12}$/.test(language)) throw new Error("字幕語言代碼無效，例如 zh、zh-TW 或 en。");
  const introPrompt = text(input.introPrompt, 1_000);
  const introBaseAssetId = text(input.introBaseAssetId, 128);
  return {
    topic: text(input.topic, 200),
    locations: normalizeTextList(input.locations),
    people: normalizeTextList(input.people),
    storySummary: text(input.storySummary, 2_000),
    audiencePromise: text(input.audiencePromise, 500),
    subtitleLanguage: language,
    ...(introPrompt ? { introPrompt } : {}),
    ...(introBaseAssetId ? { introBaseAssetId } : {}),
  };
}

function normalizeIntroTargetDuration(value: unknown): number {
  const durationMs = Math.round(Number(value));
  if (!Number.isFinite(durationMs) || durationMs < INTRO_MIN_SEGMENT_MS) {
    throw new Error("片頭目標總長至少需要 0:03。");
  }
  return durationMs;
}

function createProject(): ProjectManifest {
  const now = new Date().toISOString();
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    id: randomUUID(),
    name: "我的素材專案",
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewerVersion: PREVIEWER_VERSION,
    sortMode: "SMART_SEQUENCE",
    createdAt: now,
    updatedAt: now,
    sources: [],
    timelineOrder: [],
    timelineTransitionSeconds: 0.3,
    pendingAssetIds: [],
    excludedMainAssetIds: [],
    recentMainRemovals: [],
    introSegments: [],
    introTargetDurationMs: DEFAULT_INTRO_TARGET_DURATION_MS,
    introSegmentMaxDurationMs: DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS,
    colorSettings: DEFAULT_PROJECT_COLOR_SETTINGS,
    watermarkSettings: structuredClone(DEFAULT_WATERMARK_SETTINGS),
    introExcludedSegmentIds: [],
    recentIntroRemovals: [],
    placementDecisions: [],
    mediaInsertions: [],
    mainStartCue: structuredClone(DEFAULT_MAIN_START_CUE_SETTINGS),
    photoSoundEffect: defaultPhotoSoundEffect(),
    bgmTracks: [],
    sourceAudioVolumePercent: DEFAULT_SOURCE_AUDIO_VOLUME_PERCENT,
    aiStoryContext: defaultAiStoryContext(),
    subtitleCues: [],
    timelineRevision: 0,
    subtitleTimelineRevision: 0,
    mainTimelineRevision: 0,
    introTimelineRevision: 0,
    mainSubtitleReviewRevision: 0,
    introSubtitleReviewRevision: 0,
    audioMixPolicy: "ORIGINAL_PLUS_BGM_LIMITED_0_95",
  };
}

function looksLikeProject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.schemaVersion === 1 ||
      candidate.schemaVersion === 2 ||
      candidate.schemaVersion === 3 ||
      candidate.schemaVersion === 4 ||
      candidate.schemaVersion === 5 ||
      candidate.schemaVersion === 6 ||
      candidate.schemaVersion === 7 ||
      candidate.schemaVersion === 8 ||
      candidate.schemaVersion === 9 ||
      candidate.schemaVersion === 10 ||
      candidate.schemaVersion === 11 ||
      candidate.schemaVersion === 12 ||
      candidate.schemaVersion === 13 ||
      candidate.schemaVersion === 14 ||
      candidate.schemaVersion === 15 ||
      candidate.schemaVersion === 16 ||
      candidate.schemaVersion === 17 ||
      candidate.schemaVersion === 18 ||
      candidate.schemaVersion === 19 ||
      candidate.schemaVersion === 20 ||
      candidate.schemaVersion === 21) &&
    candidate.sourcePolicy === "READ_ONLY" &&
    candidate.previewPolicy === "DERIVED_CACHE_ONLY_NOT_MASTER" &&
    Array.isArray(candidate.sources)
  );
}

function normalizeZoomEnhancementPreset(value: unknown): ZoomEnhancementPreset {
  return value === "OFF" || value === "DETAIL" || value === "DENOISE" || value === "BALANCED"
    ? value
    : DEFAULT_ZOOM_ENHANCEMENT_PRESET;
}

// Shape-only check for loaded data; the full business-rule validation lives in setAiPublishAssets and needs the live project.
function isAiPublishAssetsShape(value: unknown): value is AiPublishAssets {
  if (!value || typeof value !== "object") return false;
  const assets = value as Record<string, unknown>;
  const topic = assets.topicSnapshot as Record<string, unknown> | null | undefined;
  return (
    Array.isArray(assets.titles) &&
    assets.titles.every(
      (title) => !!title && typeof title === "object" && typeof (title as { text?: unknown }).text === "string",
    ) &&
    Array.isArray(assets.thumbnails) &&
    Array.isArray(assets.chapters) &&
    Array.isArray(assets.hashtags) &&
    typeof assets.description === "string" &&
    !!topic &&
    typeof topic === "object" &&
    typeof topic.topic === "string"
  );
}

// Copies a corrupt file to a unique sibling name (COPYFILE_EXCL never overwrites). Throws if the copy fails,
// so the caller never replaces a file whose contents were not preserved.
async function keepCorruptCopy(filePath: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const copyPath = `${filePath}.corrupt-${stamp}-${randomUUID().slice(0, 8)}`;
  await copyFile(filePath, copyPath, constants.COPYFILE_EXCL);
  return copyPath;
}

// Best effort: keep one untouched copy of a file before it is rewritten by a migration. A different schema version
// keeps the legacy `.bak-v<schema>` name. A same-schema rewrite (previewerVersion bump, defaulted fields, demoted
// cues) is keyed by the old and new previewer version plus a digest of the original bytes, so a later, different
// rewrite is never skipped because an older backup of the same schema version already exists.
async function backupBeforeMigration(
  filePath: string,
  oldSchemaVersion: unknown,
  rewrite?: { oldPreviewerVersion: unknown },
): Promise<string | undefined> {
  if (typeof oldSchemaVersion !== "number" || !Number.isFinite(oldSchemaVersion)) return undefined;
  let backupPath: string;
  if (oldSchemaVersion !== MANIFEST_SCHEMA_VERSION) {
    backupPath = `${filePath}.bak-v${oldSchemaVersion}`;
  } else if (rewrite) {
    try {
      const digest = createHash("sha256")
        .update(await readFile(filePath))
        .digest("hex")
        .slice(0, 12);
      const tag = (value: unknown) => String(value ?? "unknown").replace(/[^A-Za-z0-9._-]/g, "_");
      backupPath = `${filePath}.bak-v${oldSchemaVersion}-${tag(rewrite.oldPreviewerVersion)}-to-${tag(PREVIEWER_VERSION)}-${digest}`;
    } catch (error) {
      console.warn(`[project-store] 無法備份專案檔：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  } else {
    return undefined;
  }
  try {
    await copyFile(filePath, backupPath, constants.COPYFILE_EXCL);
    return backupPath;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return undefined;
    console.warn(`[project-store] 無法備份舊版專案檔：${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

export const NON_LOCAL_SOURCE_ERROR =
  "來源路徑不是本機磁碟路徑（例如網路 UNC 路徑），已停用以避免連線到外部主機；請重新連結本機檔案。";

/**
 * A project file is untrusted input: a UNC source path makes Windows authenticate to that host as soon as it is
 * stat'ed. Non-local paths are moved to `blockedSourcePath` and the live path is emptied (stat("") fails like any
 * other missing file), and the asset is flagged through the existing FAILED metadata state.
 */
function quarantineNonLocalSource(asset: SourceAsset): SourceAsset {
  if (isLocalAbsolutePath(asset.sourcePath)) return asset;
  return {
    ...asset,
    sourcePath: "",
    blockedSourcePath: typeof asset.sourcePath === "string" && asset.sourcePath ? asset.sourcePath : undefined,
    metadataState: "FAILED",
    metadataError: NON_LOCAL_SOURCE_ERROR,
  };
}

function migrateProject(raw: Record<string, unknown>): ProjectManifest {
  const aiPublishAssets = isAiPublishAssetsShape(raw.aiPublishAssets)
    ? structuredClone(raw.aiPublishAssets)
    : undefined;
  if (aiPublishAssets) {
    for (const thumbnail of aiPublishAssets.thumbnails) {
      if (thumbnail.outputPath !== undefined && !isLocalAbsolutePath(thumbnail.outputPath))
        thumbnail.outputPath = undefined;
      if (thumbnail.importedPath !== undefined && !isLocalAbsolutePath(thumbnail.importedPath))
        thumbnail.importedPath = undefined;
    }
  }
  const sources = (raw.sources as SourceAsset[]).map(quarantineNonLocalSource).map((asset) => ({
    ...asset,
    sourceFileVersion: isFileVersion(asset.sourceFileVersion) ? asset.sourceFileVersion : undefined,
    mainAudioGates: normalizeAudioTrackGates(asset.mainAudioGates),
    imageDurationMs:
      asset.kind === "IMAGE"
        ? (() => {
            try {
              return validateImageDurationMs(asset.imageDurationMs ?? DEFAULT_IMAGE_DURATION_MS);
            } catch {
              return DEFAULT_IMAGE_DURATION_MS;
            }
          })()
        : undefined,
    photoSoundEnabled: asset.kind === "IMAGE" ? asset.photoSoundEnabled !== false : undefined,
    volumeSegments: Array.isArray(asset.volumeSegments)
      ? asset.volumeSegments.map((segment) => ({
          ...segment,
          volumePercent: Math.max(
            0,
            Math.min(
              MAX_MIX_VOLUME_PERCENT,
              Number.isFinite(segment.volumePercent) ? segment.volumePercent : DEFAULT_SOURCE_AUDIO_VOLUME_PERCENT,
            ),
          ),
        }))
      : [],
    mainExclusionRanges: Array.isArray(asset.mainExclusionRanges) ? asset.mainExclusionRanges : [],
    zoomSegments: Array.isArray(asset.zoomSegments)
      ? asset.zoomSegments.map((segment) => ({
          ...segment,
          enhancementPreset: normalizeZoomEnhancementPreset(segment.enhancementPreset),
        }))
      : [],
  }));
  const sourceIds = new Set(sources.map((asset) => asset.id));
  const sourceById = new Map(sources.map((asset) => [asset.id, asset]));
  const legacyBgmTrackIds = new Set(
    Array.isArray(raw.bgmTracks)
      ? (raw.bgmTracks as Array<{ id?: unknown }>).flatMap((track) => (typeof track?.id === "string" ? [track.id] : []))
      : [],
  );
  type LegacyInsertion = Partial<MediaInsertion> & { photoAssetId?: string };
  const rawInsertions = Array.isArray(raw.mediaInsertions)
    ? (raw.mediaInsertions as LegacyInsertion[])
    : Array.isArray(raw.photoInsertions)
      ? (raw.photoInsertions as LegacyInsertion[])
      : [];
  const mediaInsertions = rawInsertions.flatMap((item, index): MediaInsertion[] => {
    if (!item || typeof item !== "object") return [];
    const insertedAssetId = typeof item.insertedAssetId === "string" ? item.insertedAssetId : item.photoAssetId;
    const anchor = typeof item.anchorVideoAssetId === "string" ? sourceById.get(item.anchorVideoAssetId) : undefined;
    const inserted = typeof insertedAssetId === "string" ? sourceById.get(insertedAssetId) : undefined;
    if (
      typeof item.id !== "string" ||
      !item.id ||
      anchor?.kind !== "VIDEO" ||
      !inserted ||
      inserted.id === anchor.id ||
      !Number.isFinite(item.atMs)
    )
      return [];
    let sourceInMs = 0;
    let sourceOutMs = 0;
    if (inserted.kind === "IMAGE") sourceOutMs = imageDurationMs(inserted);
    else {
      const durationMs = inserted.mediaInfo?.durationMs;
      // A source refresh temporarily clears mediaInfo. The user-selected range
      // is still durable data; reopening must not discard the whole insertion.
      if (!durationMs && !Number.isFinite(item.sourceOutMs)) return [];
      sourceInMs = Number.isFinite(item.sourceInMs)
        ? Math.max(0, Math.round(item.sourceInMs!))
        : (inserted.previewRange?.inMs ?? 0);
      sourceOutMs = Number.isFinite(item.sourceOutMs)
        ? Math.min(durationMs || Infinity, Math.round(item.sourceOutMs!))
        : (inserted.previewRange?.outMs ?? durationMs ?? 0);
      if (sourceOutMs - sourceInMs < 100) return [];
    }
    return [
      {
        id: item.id,
        anchorVideoAssetId: anchor.id,
        insertedAssetId: inserted.id,
        atMs: Math.round(item.atMs!),
        sourceInMs,
        sourceOutMs,
        sequenceIndex: Number.isInteger(item.sequenceIndex) ? item.sequenceIndex! : index,
        previousPlacement: item.previousPlacement === "PENDING" ? "PENDING" : "TIMELINE",
        previousTimelineIndex: Number.isInteger(item.previousTimelineIndex) ? item.previousTimelineIndex! : 0,
        previousPendingIndex: Number.isInteger(item.previousPendingIndex) ? item.previousPendingIndex : undefined,
        createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date(0).toISOString(),
        insertionAudio: normalizeInsertionAudioSettings(
          item.insertionAudio,
          inserted.kind,
          legacyBgmTrackIds,
          inserted.photoSoundEnabled !== false,
        ),
      },
    ];
  });
  const insertedMediaIds = new Set(mediaInsertions.map((item) => item.insertedAssetId));
  const excludedMainAssetIds = Array.isArray(raw.excludedMainAssetIds)
    ? [...new Set(raw.excludedMainAssetIds.filter((id): id is string => typeof id === "string" && sourceIds.has(id)))]
    : [];
  const excludedMainIds = new Set(excludedMainAssetIds);
  const rawOrder = Array.isArray(raw.timelineOrder)
    ? raw.timelineOrder.filter(
        (id): id is string =>
          typeof id === "string" && sourceIds.has(id) && !excludedMainIds.has(id) && !insertedMediaIds.has(id),
      )
    : [];
  const order = [...new Set(rawOrder)];
  const rawPending = Array.isArray(raw.pendingAssetIds)
    ? raw.pendingAssetIds.filter(
        (id): id is string =>
          typeof id === "string" &&
          sourceIds.has(id) &&
          !excludedMainIds.has(id) &&
          !insertedMediaIds.has(id) &&
          !order.includes(id),
      )
    : [];
  const pending = [...new Set(rawPending)];
  const activeSources = sources.filter((asset) => !excludedMainIds.has(asset.id) && !insertedMediaIds.has(asset.id));
  if (order.length === 0 && pending.length === 0 && activeSources.length > 0)
    order.push(
      ...sortAssets(activeSources, (raw.sortMode as SortMode | undefined) ?? "SMART_SEQUENCE").map((asset) => asset.id),
    );
  else
    for (const asset of activeSources)
      if (!order.includes(asset.id) && !pending.includes(asset.id)) pending.push(asset.id);
  const recentMainRemovals = Array.isArray(raw.recentMainRemovals)
    ? (raw.recentMainRemovals as RemovedMainAsset[]).filter(
        (item) => item && excludedMainIds.has(item.assetId) && sourceIds.has(item.assetId),
      )
    : [];
  const introExcludedSegmentIds = Array.isArray(raw.introExcludedSegmentIds)
    ? [...new Set(raw.introExcludedSegmentIds.filter((id): id is string => typeof id === "string"))]
    : [];
  const introSegments = Array.isArray(raw.introSegments)
    ? (raw.introSegments as IntroSuggestion[])
        .filter((item) => item && sourceIds.has(item.assetId) && !introExcludedSegmentIds.includes(item.id))
        .map((item) => {
          const asset = sourceById.get(item.assetId)!;
          return {
            ...item,
            insertionAudio: normalizeInsertionAudioSettings(
              item.insertionAudio,
              asset.kind,
              legacyBgmTrackIds,
              asset.photoSoundEnabled !== false,
            ),
          };
        })
    : [];
  const recentIntroRemovals = Array.isArray(raw.recentIntroRemovals)
    ? (raw.recentIntroRemovals as RemovedIntroSegment[]).filter(
        (item) =>
          item?.segment && sourceIds.has(item.segment.assetId) && introExcludedSegmentIds.includes(item.segment.id),
      )
    : [];
  const longestExistingIntroMs = introSegments.reduce(
    (maximum, segment) => Math.max(maximum, segment.outMs - segment.inMs),
    0,
  );
  const introSegmentMaxDurationMs = (() => {
    try {
      return normalizeIntroSegmentMaxDuration(
        raw.introSegmentMaxDurationMs ?? Math.max(DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS, longestExistingIntroMs),
      );
    } catch {
      return Math.max(DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS, Math.min(INTRO_MAX_SEGMENT_MS, longestExistingIntroMs));
    }
  })();
  const bgmTracks = Array.isArray(raw.bgmTracks)
    ? (raw.bgmTracks as BgmTrack[])
        .map((original) =>
          Boolean(original.sourcePath) && !isLocalAbsolutePath(original.sourcePath)
            ? {
                ...original,
                sourcePath: "",
                blockedSourcePath: original.sourcePath,
                resolutionStatus: "NEEDS_LOCAL_FILE" as const,
              }
            : original,
        )
        .map((track) => ({
          ...track,
          sourceKind: track.sourceKind ?? ("LOCAL_FILE" as const),
          resolutionStatus:
            track.resolutionStatus ??
            ((track.sourcePath ? "READY" : "NEEDS_LOCAL_FILE") as "READY" | "NEEDS_LOCAL_FILE"),
          volumePercent: Math.max(
            0,
            Math.min(
              MAX_MIX_VOLUME_PERCENT,
              Number.isFinite(track.volumePercent) ? track.volumePercent : DEFAULT_BGM_VOLUME_PERCENT,
            ),
          ),
        }))
    : [];
  const sourceAudioVolumePercent = Number.isFinite(raw.sourceAudioVolumePercent)
    ? Math.max(0, Math.min(MAX_MIX_VOLUME_PERCENT, Number(raw.sourceAudioVolumePercent)))
    : DEFAULT_SOURCE_AUDIO_VOLUME_PERCENT;
  return {
    ...(raw as unknown as ProjectManifest),
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    previewerVersion: PREVIEWER_VERSION,
    sources,
    timelineOrder: order,
    timelineTransitionSeconds:
      raw.timelineTransitionSeconds === 0.5 || raw.timelineTransitionSeconds === 0.7
        ? raw.timelineTransitionSeconds
        : 0.3,
    pendingAssetIds: pending,
    excludedMainAssetIds,
    recentMainRemovals,
    introSegments,
    introTargetDurationMs: (() => {
      try {
        return normalizeIntroTargetDuration(raw.introTargetDurationMs ?? DEFAULT_INTRO_TARGET_DURATION_MS);
      } catch {
        return DEFAULT_INTRO_TARGET_DURATION_MS;
      }
    })(),
    introSegmentMaxDurationMs,
    colorSettings: normalizeProjectColorSettings(raw.colorSettings),
    watermarkSettings: normalizeWatermarkSettings(raw.watermarkSettings),
    shortsFraming: raw.shortsFraming === undefined ? undefined : normalizeShortsFraming(raw.shortsFraming),
    introExcludedSegmentIds,
    recentIntroRemovals,
    placementDecisions: Array.isArray(raw.placementDecisions)
      ? (raw.placementDecisions as ProjectManifest["placementDecisions"])
      : [],
    mediaInsertions,
    mainStartCue: {
      enabled: (raw.mainStartCue as Partial<MainStartCueSettings> | undefined)?.enabled !== false,
      durationMs: Math.max(
        100,
        Math.min(
          3_000,
          Number.isFinite((raw.mainStartCue as Partial<MainStartCueSettings> | undefined)?.durationMs)
            ? Math.round((raw.mainStartCue as MainStartCueSettings).durationMs)
            : DEFAULT_MAIN_START_CUE_SETTINGS.durationMs,
        ),
      ),
    },
    photoSoundEffect: defaultPhotoSoundEffect(),
    // Explicit key so a malformed value from ...raw is dropped rather than kept.
    photoSoundDelayMs: normalizePhotoSoundDelayMs(raw.photoSoundDelayMs),
    bgmTracks,
    recentBgmRemovals: Array.isArray(raw.recentBgmRemovals)
      ? (raw.recentBgmRemovals as RemovedBgmTrack[]).filter(
          (item) =>
            typeof item?.fileName === "string" &&
            Number.isFinite(item.sizeBytes) &&
            Array.isArray(item.usedByInstanceIds),
        )
      : undefined,
    sourceAudioVolumePercent,
    aiStoryContext: normalizeAiStoryContext(raw.aiStoryContext),
    // Explicit key so a malformed value from ...raw is dropped rather than kept.
    aiPublishAssets,
    subtitleCues: Array.isArray(raw.subtitleCues)
      ? (raw.subtitleCues as SubtitleCue[]).map((cue) => ({
          ...cue,
          lineWidthChars: Number.isInteger(cue.lineWidthChars)
            ? Math.max(6, Math.min(60, cue.lineWidthChars!))
            : undefined,
          position:
            cue.position && Number.isInteger(cue.position.xPercent) && Number.isInteger(cue.position.yPercent)
              ? {
                  xPercent: Math.max(5, Math.min(95, cue.position.xPercent)),
                  yPercent: Math.max(5, Math.min(95, cue.position.yPercent)),
                }
              : undefined,
          timelineScope: cue.timelineScope === "INTRO" ? "INTRO" : "MAIN",
          origin: cue.origin ?? "MANUAL",
          reviewStatus: cue.reviewStatus ?? "CONFIRMED",
        }))
      : [],
    timelineRevision: Number.isInteger(raw.timelineRevision) ? (raw.timelineRevision as number) : 0,
    subtitleTimelineRevision: Number.isInteger(raw.subtitleTimelineRevision)
      ? (raw.subtitleTimelineRevision as number)
      : 0,
    mainTimelineRevision: Number.isInteger(raw.mainTimelineRevision)
      ? (raw.mainTimelineRevision as number)
      : Number.isInteger(raw.timelineRevision)
        ? (raw.timelineRevision as number)
        : 0,
    introTimelineRevision: Number.isInteger(raw.introTimelineRevision)
      ? (raw.introTimelineRevision as number)
      : Number.isInteger(raw.timelineRevision)
        ? (raw.timelineRevision as number)
        : 0,
    mainSubtitleReviewRevision: Number.isInteger(raw.mainSubtitleReviewRevision)
      ? (raw.mainSubtitleReviewRevision as number)
      : Number.isInteger(raw.subtitleTimelineRevision)
        ? (raw.subtitleTimelineRevision as number)
        : 0,
    introSubtitleReviewRevision: Number.isInteger(raw.introSubtitleReviewRevision)
      ? (raw.introSubtitleReviewRevision as number)
      : Number.isInteger(raw.subtitleTimelineRevision)
        ? (raw.subtitleTimelineRevision as number)
        : 0,
    audioMixPolicy: "ORIGINAL_PLUS_BGM_LIMITED_0_95",
  };
}

/** Persist the review status of stale scopes, rather than relying on a UI-only draft projection. */
function demoteStaleConfirmedCues(project: ProjectManifest): boolean {
  let changed = false;
  const stale = (scope: SubtitleTimelineScope) =>
    scope === "INTRO"
      ? (project.introSubtitleReviewRevision ?? project.subtitleTimelineRevision) !==
        (project.introTimelineRevision ?? project.timelineRevision)
      : (project.mainSubtitleReviewRevision ?? project.subtitleTimelineRevision) !==
        (project.mainTimelineRevision ?? project.timelineRevision);
  project.subtitleCues = project.subtitleCues.map((cue) => {
    if (!stale(cue.timelineScope ?? "MAIN") || (cue.reviewStatus ?? "CONFIRMED") !== "CONFIRMED") return cue;
    changed = true;
    return { ...cue, reviewStatus: "DRAFT" };
  });
  return changed;
}

/** Windows project files are case-insensitive; Save As must not fork the same file. */
export function sameProjectFilePath(left: string, right: string, windows = process.platform === "win32"): boolean {
  const resolver = windows ? path.win32 : path;
  const a = resolver.resolve(left);
  const b = resolver.resolve(right);
  return windows ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Identifies which project a background job started against. `generation` changes whenever the open project is
 * replaced (new, open, save-as), even if the id is unchanged, so a job can never commit into a different project.
 */
export interface ProjectContext {
  readonly projectId: string;
  readonly generation: number;
}

export class StaleProjectContextError extends Error {
  constructor() {
    super("專案已切換或重新開啟，已捨棄這項背景作業的結果。");
    this.name = "StaleProjectContextError";
  }
}

export function isStaleProjectContextError(error: unknown): error is StaleProjectContextError {
  return (
    error instanceof StaleProjectContextError || (error instanceof Error && error.name === "StaleProjectContextError")
  );
}

/** Only these technical fields may be written back by a probe or refresh; user edits are never part of it. */
export interface SourceTechnicalPatch {
  sizeBytes?: number;
  fileModifiedAt?: string;
  sourceFileVersion?: SourceAsset["sourceFileVersion"];
  previewCacheKey?: string;
  metadataState?: SourceAsset["metadataState"];
  metadataError?: string;
  mediaInfo?: SourceAsset["mediaInfo"];
  photoInfoVersion?: number;
}

/** A referenced file that was found at a new location. */
export interface MediaLink {
  id: string;
  type: "SOURCE" | "BGM";
  previousPath: string;
  filePath: string;
  sizeBytes: number;
  fileModifiedAt: string;
  sourceFileVersion: NonNullable<SourceAsset["sourceFileVersion"]>;
  previewCacheKey: string;
  /** Same size and modified time: measured metadata and reviewed subtitles stay valid. */
  sameContent: boolean;
}

/** A replaced file may be shorter: keep the user's trims, but cut whatever now lies past its end. */
function fitEditsToDuration(asset: SourceAsset): SourceAsset {
  const durationMs = asset.mediaInfo?.durationMs;
  if (asset.kind !== "VIDEO" || !durationMs) return asset;
  const outMs = Math.min(asset.previewRange?.outMs ?? durationMs, durationMs);
  const inMs = asset.previewRange?.inMs ?? 0;
  const previewRange = asset.previewRange && outMs - inMs >= 100 ? { inMs, outMs } : undefined;
  const allowed = previewRange ?? { inMs: 0, outMs: durationMs };
  const pastEnd = (range: { endMs: number }) => range.endMs > durationMs;
  if (
    asset.previewRange?.outMs === previewRange?.outMs &&
    !asset.volumeSegments?.some(pastEnd) &&
    !asset.mainExclusionRanges?.some(pastEnd) &&
    !asset.zoomSegments?.some(pastEnd)
  )
    return asset;
  return {
    ...asset,
    previewRange,
    volumeSegments: clipVolumeSegments(asset.volumeSegments ?? [], allowed).segments,
    mainExclusionRanges: clipMainExclusionRanges(asset.mainExclusionRanges ?? [], allowed).ranges,
    zoomSegments: clipZoomSegments(asset.zoomSegments ?? [], allowed).segments,
  };
}

const BACKUP_INTERVAL_MS = 10 * 60_000;
const BACKUP_KEEP_RECENT = 20;
const BACKUP_KEEP_DAYS = 14;

/** Local time, so a file name in the open dialog reads like the clock the user worked by. */
function backupStamp(date = new Date()): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return [
    [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-"),
    [two(date.getHours()), two(date.getMinutes()), two(date.getSeconds())].join("-"),
  ].join("_");
}

/** Newest copies plus the last copy of each recent day; the rest can go. `names` start with `backupStamp`. */
export function expiredBackups(names: readonly string[]): string[] {
  const newestFirst = [...names].sort().reverse();
  const keep = new Set(newestFirst.slice(0, BACKUP_KEEP_RECENT));
  const days = new Set<string>();
  for (const name of newestFirst) {
    const day = name.slice(0, 10);
    if (days.has(day) || days.size >= BACKUP_KEEP_DAYS) continue;
    days.add(day);
    keep.add(name);
  }
  return newestFirst.filter((name) => !keep.has(name));
}

async function isFile(filePath: string): Promise<boolean> {
  return stat(filePath).then(
    (item) => item.isFile(),
    () => false,
  );
}

async function isDirectory(directory: string): Promise<boolean> {
  return stat(directory).then(
    (item) => item.isDirectory(),
    () => false,
  );
}

function sameProjectContent(left: ProjectManifest, right: ProjectManifest): boolean {
  return isDeepStrictEqual(
    JSON.parse(JSON.stringify({ ...left, updatedAt: "" })),
    JSON.parse(JSON.stringify({ ...right, updatedAt: "" })),
  );
}

export class ProjectStore {
  private current: ProjectManifest = createProject();
  private generation = 0;
  private writeChain: Promise<void> = Promise.resolve();
  private activeProjectPath?: string;
  /** The named project file could not be read at startup (usually its drive is unplugged); edits stay in the mirror. */
  private detached?: { filePath: string; baseUpdatedAt: string };
  private technicalChange?: { updatedAt: string; editVersion: string };
  private lastBackup?: { projectId: string; at: number };
  private startupRecoveryNotice?: string;
  private switchRecoveryPending = false;
  private undoStack: ProjectManifest[] = [];
  private redoStack: ProjectManifest[] = [];
  private readonly historyLimit = 50;
  private readonly changeListeners = new Set<(event: ProjectChangedEvent) => void>();
  readonly manifestPath: string;
  readonly sessionPath: string;
  readonly switchJournalPath: string;
  readonly backupRoot: string;

  constructor(private readonly dataRoot: string) {
    this.manifestPath = path.join(dataRoot, "projects", "default", "project.source-manifest.json");
    this.sessionPath = path.join(dataRoot, "projects", "active-project.json");
    this.switchJournalPath = path.join(dataRoot, "projects", "project-switch-journal.json");
    this.backupRoot = path.join(dataRoot, "projects", "backups");
  }

  async initialize(): Promise<ProjectManifest> {
    await mkdir(path.dirname(this.manifestPath), { recursive: true });
    const recoveredSwitch = await this.recoverInterruptedSwitch();
    this.switchRecoveryPending = false;
    let corruptManifestCopy: string | undefined;
    let mirrorLoaded = false;
    try {
      const parsed: unknown = JSON.parse(await readFile(this.manifestPath, "utf8"));
      if (!looksLikeProject(parsed)) throw new Error("manifest schema 不相容");
      const migrated =
        parsed.schemaVersion !== MANIFEST_SCHEMA_VERSION ||
        parsed.previewerVersion !== PREVIEWER_VERSION ||
        !Array.isArray(parsed.excludedMainAssetIds) ||
        !Array.isArray(parsed.recentMainRemovals) ||
        !Array.isArray(parsed.introSegments) ||
        !Number.isFinite(parsed.introTargetDurationMs) ||
        !Number.isFinite(parsed.introSegmentMaxDurationMs) ||
        !parsed.colorSettings ||
        !parsed.watermarkSettings ||
        !Array.isArray(parsed.introExcludedSegmentIds) ||
        !Array.isArray(parsed.recentIntroRemovals) ||
        !Array.isArray(parsed.mediaInsertions) ||
        !parsed.mainStartCue ||
        !parsed.photoSoundEffect ||
        !parsed.aiStoryContext ||
        !Number.isFinite(parsed.sourceAudioVolumePercent) ||
        (parsed.timelineTransitionSeconds !== 0.3 &&
          parsed.timelineTransitionSeconds !== 0.5 &&
          parsed.timelineTransitionSeconds !== 0.7) ||
        (parsed.sources as Partial<SourceAsset>[]).some(
          (asset) =>
            !Array.isArray(asset.zoomSegments) || asset.zoomSegments.some((segment) => !segment.enhancementPreset),
        );
      this.current = migrateProject(parsed);
      mirrorLoaded = true;
      const demoted = demoteStaleConfirmedCues(this.current);
      if (migrated || demoted) {
        // Back up the untouched manifest before ANY rewrite, not only on a schema-number change.
        await backupBeforeMigration(this.manifestPath, parsed.schemaVersion, {
          oldPreviewerVersion: parsed.previewerVersion,
        });
        await this.writeProjectFile(this.manifestPath, this.current);
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        this.current = createProject();
        await this.writeProjectFile(this.manifestPath, this.current);
      } else if (error instanceof SyntaxError) {
        // Corrupt JSON: keep the broken bytes before anything can overwrite them, then fall back to the session pointer.
        // Unknown-but-valid schemas still throw so a newer app's data is never replaced.
        corruptManifestCopy = await keepCorruptCopy(this.manifestPath);
        this.current = createProject();
      } else {
        throw error;
      }
    }
    // A broken session pointer or unreadable project file only means "no active project file".
    let reopened: { project: ProjectManifest; filePath: string } | undefined;
    let sessionNotice: string | undefined;
    const session = await this.readSession();
    this.detached = undefined;
    this.activeProjectPath = undefined;
    if (session) {
      try {
        reopened = { project: (await this.readProjectFile(session.filePath)).project, filePath: session.filePath };
      } catch (error) {
        if (mirrorLoaded) sessionNotice = await this.detachFromProjectFile(session, error);
      }
    }
    if (reopened) {
      sessionNotice = await this.adoptReopenedProject(
        reopened,
        mirrorLoaded ? this.current : undefined,
        session?.baseUpdatedAt,
      );
    } else if (corruptManifestCopy) await this.writeProjectFile(this.manifestPath, this.current);
    this.startupRecoveryNotice = corruptManifestCopy
      ? reopened
        ? `內部專案清單已損毀，已從上次開啟的專案檔復原。損毀副本：${corruptManifestCopy}`
        : `內部專案清單已損毀，且找不到可復原的專案檔，已建立新專案。損毀副本：${corruptManifestCopy}`
      : (sessionNotice ?? (recoveredSwitch ? "已復原上次中斷的專案切換，保留原專案。" : undefined));
    this.generation += 1;
    this.clearHistory();
    return this.getProject();
  }

  private async readSession(): Promise<{ filePath: string; baseUpdatedAt?: string } | undefined> {
    try {
      const session = JSON.parse(await readFile(this.sessionPath, "utf8")) as Record<string, unknown> | null;
      if (typeof session?.filePath !== "string" || !session.filePath.trim()) return undefined;
      return {
        filePath: path.resolve(session.filePath),
        ...(typeof session.detachedBaseUpdatedAt === "string" ? { baseUpdatedAt: session.detachedBaseUpdatedAt } : {}),
      };
    } catch {
      return undefined;
    }
  }

  /**
   * Keeps working on the internal mirror while the named file is unreachable. The revision both copies still shared
   * is recorded once, so the next start can tell which side changed instead of overwriting one with the other.
   */
  private async detachFromProjectFile(
    session: { filePath: string; baseUpdatedAt?: string },
    reason: unknown,
  ): Promise<string> {
    const baseUpdatedAt = session.baseUpdatedAt ?? this.current.updatedAt;
    this.detached = { filePath: session.filePath, baseUpdatedAt };
    if (!session.baseUpdatedAt)
      await this.writeJsonFile(this.sessionPath, { filePath: session.filePath, detachedBaseUpdatedAt: baseUpdatedAt });
    if (await isFile(session.filePath)) {
      const detail = reason instanceof Error ? reason.message : String(reason);
      return `專案檔目前無法使用：${session.filePath}（${detail}）現在開啟的是這台電腦上的同一份內容，請用「另存專案…」存成新檔。`;
    }
    return `找不到專案檔：${session.filePath}（可能是硬碟還沒接上）。現在開啟的是這台電腦上的同一份內容，修改會先存在這裡；接上硬碟後按「儲存專案」或重新啟動，就會寫回專案檔。`;
  }

  /** The named file is readable again: pick the side that changed, and never drop the other without a backup. */
  private async adoptReopenedProject(
    reopened: { project: ProjectManifest; filePath: string },
    mirror: ProjectManifest | undefined,
    baseUpdatedAt: string | undefined,
  ): Promise<string | undefined> {
    const differs = mirror !== undefined && !sameProjectContent(mirror, reopened.project);
    const sameId = mirror?.id === reopened.project.id;
    const mirrorChanged = differs && (baseUpdatedAt === undefined || mirror.updatedAt !== baseUpdatedAt);
    const fileUnchanged = baseUpdatedAt !== undefined && reopened.project.updatedAt === baseUpdatedAt;
    let notice: string | undefined;
    if (mirror && mirrorChanged && sameId && fileUnchanged) {
      await this.backupProject(reopened.project, "寫回前");
      try {
        await this.persistProject(mirror, reopened.filePath);
      } catch (error) {
        return this.detachFromProjectFile({ filePath: reopened.filePath, baseUpdatedAt }, error);
      }
      notice = `專案檔已接回，並寫入先前存在這台電腦的修改：${reopened.filePath}`;
    } else {
      if (mirror && mirrorChanged) {
        const copy = await this.backupProject(mirror, "未合併");
        if (sameId && copy && (baseUpdatedAt !== undefined || mirror.updatedAt > reopened.project.updatedAt))
          notice = `已開啟專案檔的內容。這台電腦上另有一份不同的修改，已保留成備份「${path.basename(copy)}」，需要時用「檔案 → 從自動備份開啟…」取回。`;
      }
      await this.writeProjectFile(this.manifestPath, reopened.project);
      this.current = reopened.project;
    }
    if (baseUpdatedAt !== undefined) await this.writeJsonFile(this.sessionPath, { filePath: reopened.filePath });
    this.activeProjectPath = reopened.filePath;
    return notice;
  }

  /** Best effort: a failed backup must never block the edit or the project switch it protects. */
  private async backupProject(project: ProjectManifest, label?: string): Promise<string | undefined> {
    if (!project.sources.length && !project.subtitleCues.length && !project.bgmTracks.length) return undefined;
    const directory = this.backupDirectory(project.id);
    const filePath = path.join(
      directory,
      `${backupStamp()}${label ? `-${label}-${randomUUID().slice(0, 4)}` : ""}.swproj`,
    );
    try {
      await this.writeJsonFile(filePath, project);
      const automatic = (await readdir(directory)).filter((name) => /^[\d_-]{19}\.swproj$/.test(name));
      await Promise.all(expiredBackups(automatic).map((name) => rm(path.join(directory, name), { force: true })));
      return filePath;
    } catch (error) {
      console.warn(`[project-store] 無法寫入自動備份：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  /** Copies the state before an edit, at most once every ten minutes per project. */
  private async backupBeforeEdit(): Promise<void> {
    const now = Date.now();
    const { id } = this.current;
    if (this.lastBackup?.projectId === id && now - this.lastBackup.at < BACKUP_INTERVAL_MS) return;
    // An empty project or a failed write leaves no copy, so the next edit tries again.
    if (await this.backupProject(this.current)) this.lastBackup = { projectId: id, at: now };
  }

  /** Project ids come from project files, so only a plain id may become a folder name. */
  backupDirectory(projectId = this.current.id): string {
    const safe = /^[A-Za-z0-9-]{1,64}$/.test(projectId)
      ? projectId
      : createHash("sha256").update(projectId).digest("hex").slice(0, 32);
    return path.join(this.backupRoot, safe);
  }

  getProject(): ProjectManifest {
    return clone(this.current);
  }
  /** Capture before any await (or dialog) so later commits can prove they still target the same project. */
  getProjectContext(): ProjectContext {
    return { projectId: this.current.id, generation: this.generation };
  }
  isCurrentProjectContext(context: ProjectContext): boolean {
    return context.generation === this.generation && context.projectId === this.current.id;
  }
  subscribe(listener: (event: ProjectChangedEvent) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }
  getHistoryState(): ProjectHistoryState {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
    };
  }
  /** The project file the user knows, also while it cannot be reached. */
  private get namedFilePath(): string | undefined {
    return this.activeProjectPath ?? this.detached?.filePath;
  }
  /**
   * Changes with every edit, but not when the app only learned something about a file (its length, a new timestamp).
   * Callers send it back to prove that they have seen the latest edits.
   */
  getEditVersion(): string {
    return this.technicalChange?.updatedAt === this.current.updatedAt
      ? this.technicalChange.editVersion
      : this.current.updatedAt;
  }
  getProjectFileState(): ProjectFileState {
    return {
      filePath: this.namedFilePath,
      ...(this.detached && this.detached.baseUpdatedAt !== this.current.updatedAt ? { notWrittenBack: true } : {}),
      ...(this.startupRecoveryNotice ? { recoveryNotice: this.startupRecoveryNotice } : {}),
    };
  }
  /** Decoded copies of photos FFmpeg cannot use directly (`PhotoDecoder`). */
  getPhotoCacheRoot(): string {
    return path.join(this.dataRoot, "cache", "photos");
  }
  getRenderStateRoot(): string {
    return path.join(this.dataRoot, "projects", "render-state");
  }
  getAsset(assetId: string): SourceAsset | undefined {
    const asset = this.current.sources.find((item) => item.id === assetId);
    return asset ? clone(asset) : undefined;
  }

  async saveProject(): Promise<ProjectFileResult> {
    const context = this.getProjectContext();
    const filePath = this.namedFilePath;
    if (!filePath) throw new Error("此專案尚未命名儲存，請先使用「另存專案」。");
    const project = await this.queueProjectFileOperation(async () => {
      if (!this.isCurrentProjectContext(context)) throw new StaleProjectContextError();
      const next = { ...clone(this.current), updatedAt: new Date().toISOString() };
      if (this.detached) await this.assertCanReattach(this.detached);
      await this.persistProject(next, filePath);
      if (this.detached) {
        await this.writeJsonFile(this.sessionPath, { filePath });
        this.activeProjectPath = filePath;
        this.detached = undefined;
      }
      const previous = this.getProject();
      this.current = next;
      this.emitChanged(previous, next, ["SETTINGS"]);
      return this.getProject();
    });
    return { project, filePath };
  }

  /** Saving to a file that was unreachable at startup must not overwrite work someone did there meanwhile. */
  private async assertCanReattach(detached: { filePath: string; baseUpdatedAt: string }): Promise<void> {
    const { filePath, baseUpdatedAt } = detached;
    if (!(await isFile(filePath))) {
      if (await isDirectory(path.dirname(filePath))) return; // The file was moved or deleted; write it again.
      throw new Error(`還找不到專案檔的位置：${filePath}。修改已存在這台電腦，接上硬碟後再按一次「儲存專案」。`);
    }
    const file = (await this.readProjectFile(filePath)).project;
    if (file.id !== this.current.id || file.updatedAt !== baseUpdatedAt)
      throw new Error("專案檔在別的地方被改過，沒有覆蓋它。請用「另存專案…」把目前內容存成新檔。");
    await this.backupProject(file, "寫回前");
  }

  async saveProjectAs(filePath: string, projectName: string): Promise<ProjectFileResult> {
    const context = this.getProjectContext();
    const resolved = path.resolve(filePath);
    const name = projectName.trim();
    if (!name) throw new Error("專案名稱不可空白。");
    if (path.extname(resolved).toLowerCase() !== ".swproj") throw new Error("另存專案必須使用 .swproj 檔名。");
    const project = await this.queueProjectFileOperation(async () => {
      if (!this.isCurrentProjectContext(context)) throw new StaleProjectContextError();
      await this.assertExternalProjectPath(resolved);
      await assertOutputPathNotProtected(resolved, protectedProjectPaths(this.current));
      // Saving to a different path forks the project: output/resume and subtitle keys must not collide.
      const namedPath = this.namedFilePath;
      const fork = namedPath !== undefined && !sameProjectFilePath(namedPath, resolved);
      const next = {
        ...clone(this.current),
        ...(fork ? { id: randomUUID(), createdAt: new Date().toISOString() } : {}),
        name,
        updatedAt: new Date().toISOString(),
      };
      await this.writeJsonFilesTogether([
        { filePath: resolved, value: next },
        { filePath: this.manifestPath, value: next },
        { filePath: this.sessionPath, value: { filePath: resolved } },
      ]);
      const previous = this.getProject();
      this.current = next;
      this.activeProjectPath = resolved;
      this.detached = undefined;
      this.generation += 1;
      this.clearHistory();
      this.emitChanged(previous, next, ["SETTINGS"]);
      return this.getProject();
    });
    return { project, filePath: resolved };
  }

  /**
   * Starts a brand-new empty project. The previously opened project file is never written:
   * the new project only lives in the internal manifest until the user chooses "save as".
   */
  async newProject(): Promise<NewProjectResult> {
    const project = await this.queueProjectFileOperation(async () => {
      const next = createProject();
      if (!this.activeProjectPath) await this.backupProject(this.current);
      return this.replaceProject(next);
    });
    return { project, filePath: undefined };
  }

  /** Must run inside `queueProjectFileOperation`. Without a file the project only lives in the app until 另存. */
  private async replaceProject(next: ProjectManifest, filePath?: string): Promise<ProjectManifest> {
    // An empty session pointer is ignored by initialize(), so a restart will not reopen the old file.
    await this.writeJsonFilesTogether([
      { filePath: this.manifestPath, value: next },
      { filePath: this.sessionPath, value: filePath ? { filePath } : {} },
    ]);
    const previous = this.getProject();
    this.current = next;
    this.activeProjectPath = filePath;
    this.detached = undefined;
    this.generation += 1;
    this.clearHistory();
    this.emitChanged(previous, next, [
      "SOURCES",
      "MAIN_TIMELINE",
      "INTRO_TIMELINE",
      "BGM",
      "SUBTITLES",
      "AI_CONTEXT",
      "SETTINGS",
    ]);
    return this.getProject();
  }

  /**
   * Opens a copy as an unnamed project. The named project file is not touched until the user picks 另存, so looking
   * at an old backup can never destroy newer work.
   */
  async openBackup(filePath: string): Promise<NewProjectResult> {
    const project = await this.queueProjectFileOperation(async () => {
      const { project: opened } = await this.readProjectFile(path.resolve(filePath), true);
      await this.backupProject(this.current);
      return this.replaceProject(opened);
    });
    return { project, filePath: undefined };
  }

  async openProject(filePath: string): Promise<ProjectFileResult> {
    const resolved = path.resolve(filePath);
    let backupPath: string | undefined;
    const project = await this.queueProjectFileOperation(async () => {
      const read = await this.readProjectFile(resolved);
      const opened = read.project;
      backupPath = read.backupPath;
      if (!this.activeProjectPath) await this.backupProject(this.current);
      return this.replaceProject(opened, resolved);
    });
    return {
      project,
      filePath: resolved,
      ...(backupPath
        ? {
            backupNotice: `已為升級前的專案保留備份：${path.basename(backupPath)}。確認專案一切正常後，可自行刪除這個備份檔。`,
          }
        : {}),
    };
  }

  /** Pass the context captured when the job started; the commit is refused inside the write queue if it is stale. */
  async addAssets(assets: SourceAsset[], context?: ProjectContext): Promise<ProjectManifest> {
    return (await this.addImportedAssets(assets, context)).project;
  }

  /** Admission and result accounting happen inside the same serialized commit. */
  async addImportedAssets(
    assets: SourceAsset[],
    context?: ProjectContext,
    signal?: AbortSignal,
  ): Promise<{ project: ProjectManifest; addedAssetIds: string[] }> {
    const addedAssetIds: string[] = [];
    const project = await this.mutate(
      (project) => {
        const existing = new Set(project.sources.map((asset) => asset.id));
        const isInitialBatch = project.sources.length === 0;
        let nextOrder = project.sources.reduce((max, asset) => Math.max(max, asset.addedOrder), -1) + 1;
        for (const input of assets) {
          if (existing.has(input.id)) continue;
          const asset = {
            ...input,
            addedOrder: nextOrder++,
            imageDurationMs:
              input.kind === "IMAGE"
                ? validateImageDurationMs(input.imageDurationMs ?? DEFAULT_IMAGE_DURATION_MS)
                : undefined,
            photoSoundEnabled: input.kind === "IMAGE" ? input.photoSoundEnabled !== false : undefined,
            mainAudioGates: normalizeAudioTrackGates(input.mainAudioGates),
            volumeSegments: input.volumeSegments ?? [],
            mainExclusionRanges: input.mainExclusionRanges ?? [],
            zoomSegments: input.zoomSegments ?? [],
          };
          project.sources.push(asset);
          existing.add(asset.id);
          addedAssetIds.push(asset.id);
          if (isInitialBatch) project.timelineOrder.push(asset.id);
          else project.pendingAssetIds.push(asset.id);
        }
        if (isInitialBatch && addedAssetIds.length > 0) {
          project.timelineOrder = sortAssets(project.sources, project.sortMode).map((asset) => asset.id);
          this.bumpTimeline(project);
        }
      },
      true,
      context,
      signal,
    );
    return { project, addedAssetIds };
  }

  /**
   * Patches only the technical fields a probe or refresh produced. Returns undefined (commits nothing) when the asset
   * was removed, its source path changed, or the guard values no longer match the file the probe measured.
   * User edits (trim, image duration, zoom, audio settings, sort) are never overwritten.
   */
  async patchSourceTechnical(
    context: ProjectContext,
    assetId: string,
    guard: {
      sourcePath: string;
      sizeBytes?: number;
      fileModifiedAt?: string;
      sourceFileVersion?: SourceAsset["sourceFileVersion"];
    },
    patch: SourceTechnicalPatch,
  ): Promise<SourceAsset | undefined> {
    let patched: SourceAsset | undefined;
    // Apply the same guarded technical update to historic snapshots after the
    // durable write succeeds. Undo should restore user edits, not roll back
    // newer filesystem/probe facts (or turn a READY source back into PENDING).
    const patchSnapshot = (project: ProjectManifest): SourceAsset | undefined => {
      const index = project.sources.findIndex((item) => item.id === assetId);
      if (index < 0) return;
      const existing = project.sources[index];
      if (existing.sourcePath !== guard.sourcePath) return;
      if (guard.sizeBytes !== undefined && existing.sizeBytes !== guard.sizeBytes) return;
      if (guard.fileModifiedAt !== undefined && existing.fileModifiedAt !== guard.fileModifiedAt) return;
      if (Object.hasOwn(guard, "sourceFileVersion")) {
        const expected = guard.sourceFileVersion;
        const actual = existing.sourceFileVersion;
        if (expected === undefined ? actual !== undefined : !actual || !sameFileVersion(expected, actual)) return;
      }
      // An older concurrent probe failure must not downgrade already available metadata.
      if (patch.metadataState === "FAILED" && existing.metadataState === "READY" && !hasOutdatedPhotoInfo(existing))
        return existing;
      const updated = fitEditsToDuration({ ...existing, ...patch });
      if (Object.hasOwn(patch, "mediaInfo")) {
        const before = hasOutdatedPhotoInfo(existing)
          ? (existing.mediaInfoBefore ?? existing.mediaInfo)
          : existing.mediaInfoBefore;
        // Another file at the same place starts without a past.
        if (updated.mediaInfo && before && !isDeepStrictEqual(before, updated.mediaInfo))
          updated.mediaInfoBefore = before;
        else delete updated.mediaInfoBefore;
      }
      project.sources[index] = updated;
      const changedSource =
        existing.sizeBytes !== updated.sizeBytes ||
        existing.fileModifiedAt !== updated.fileModifiedAt ||
        Boolean(
          existing.sourceFileVersion &&
          updated.sourceFileVersion &&
          !sameFileContent(existing.sourceFileVersion, updated.sourceFileVersion),
        );
      const changedDuration =
        existing.kind === "VIDEO" &&
        (existing.mediaInfo?.durationMs !== updated.mediaInfo?.durationMs ||
          JSON.stringify(existing.previewRange) !== JSON.stringify(updated.previewRange));
      if (changedSource || changedDuration) {
        const affectsMain =
          project.timelineOrder.includes(assetId) ||
          project.mediaInsertions.some(
            (item) => item.insertedAssetId === assetId && project.timelineOrder.includes(item.anchorVideoAssetId),
          );
        const affectsIntro = project.introSegments.some((item) => item.assetId === assetId);
        if (affectsMain || affectsIntro) {
          // Filesystem/probe changes can alter the reviewed footage or shift later clips.
          // Do not guess that existing subtitle anchors still match the new media.
          this.bumpTimeline(project, affectsMain && affectsIntro ? "BOTH" : affectsMain ? "MAIN" : "INTRO");
          // Historic snapshots must also stay unreviewed after the non-undoable refresh.
          demoteStaleConfirmedCues(project);
        }
      }
      return updated;
    };
    await this.mutate(
      (project) => {
        const result = patchSnapshot(project);
        if (result) patched = clone(result);
      },
      false,
      context,
      undefined,
      patchSnapshot,
      true,
    );
    return patched;
  }

  /** Points media at its new location. Like a probe result this is a disk fact, so undo does not bring back the old path. */
  async relinkMedia(links: readonly MediaLink[], context: ProjectContext): Promise<ProjectManifest> {
    const sources = new Map(links.filter((link) => link.type === "SOURCE").map((link) => [link.id, link]));
    const music = new Map(links.filter((link) => link.type === "BGM").map((link) => [link.id, link]));
    const relink = (project: ProjectManifest) => {
      const changed: string[] = [];
      project.sources = project.sources.map((asset) => {
        const link = sources.get(asset.id);
        if (!link || (asset.sourcePath || asset.blockedSourcePath || "") !== link.previousPath) return asset;
        if (!link.sameContent) changed.push(asset.id);
        const { blockedSourcePath: _blocked, ...rest } = asset;
        return {
          ...rest,
          sourcePath: link.filePath,
          fileName: path.basename(link.filePath),
          extension: path.extname(link.filePath).toLowerCase(),
          sizeBytes: link.sizeBytes,
          fileModifiedAt: link.fileModifiedAt,
          sourceFileVersion: link.sourceFileVersion,
          previewCacheKey: link.previewCacheKey,
          ...(link.sameContent && asset.metadataState === "READY"
            ? {}
            : {
                metadataState: "PENDING" as const,
                metadataError: undefined,
                mediaInfo: undefined,
                mediaInfoBefore: undefined,
              }),
        };
      });
      project.bgmTracks = project.bgmTracks.map((track) => {
        const link = music.get(track.id);
        if (!link || (track.sourcePath || track.blockedSourcePath || "") !== link.previousPath) return track;
        const { blockedSourcePath: _blocked, ...rest } = track;
        return {
          ...rest,
          sourcePath: link.filePath,
          fileName: path.basename(link.filePath),
          resolutionStatus: "READY" as const,
        };
      });
      // Other footage may not match the reviewed subtitles any more.
      const affectsIntro = project.introSegments.some((item) => changed.includes(item.assetId));
      const affectsMain = changed.some(
        (id) =>
          project.timelineOrder.includes(id) || project.mediaInsertions.some((item) => item.insertedAssetId === id),
      );
      if (affectsMain || affectsIntro) {
        this.bumpTimeline(project, affectsMain && affectsIntro ? "BOTH" : affectsMain ? "MAIN" : "INTRO");
        demoteStaleConfirmedCues(project);
      }
    };
    return this.mutate(relink, false, context, undefined, relink);
  }

  async updateAsset(asset: SourceAsset): Promise<SourceAsset> {
    await this.mutate((project) => {
      const index = project.sources.findIndex((item) => item.id === asset.id);
      if (index < 0) throw new Error("找不到來源項目。");
      project.sources[index] = {
        ...asset,
        imageDurationMs:
          asset.kind === "IMAGE"
            ? validateImageDurationMs(asset.imageDurationMs ?? DEFAULT_IMAGE_DURATION_MS)
            : undefined,
        photoSoundEnabled: asset.kind === "IMAGE" ? asset.photoSoundEnabled !== false : undefined,
        mainAudioGates: normalizeAudioTrackGates(asset.mainAudioGates),
        volumeSegments: asset.volumeSegments ?? [],
        mainExclusionRanges: asset.mainExclusionRanges ?? [],
        zoomSegments: asset.zoomSegments ?? [],
      };
    }, false);
    return clone(this.getAsset(asset.id)!);
  }

  async removeMainAsset(assetId: string): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      if (!project.sources.some((asset) => asset.id === assetId)) throw new Error("找不到來源項目。");
      if (project.excludedMainAssetIds.includes(assetId)) return;
      const previousTimelineIndex = project.timelineOrder.indexOf(assetId);
      const wasPending = project.pendingAssetIds.includes(assetId);
      if (previousTimelineIndex < 0 && !wasPending) throw new Error("素材目前不在正片或待決定清單中。");
      const record: RemovedMainAsset = {
        assetId,
        previousTimelineIndex: previousTimelineIndex >= 0 ? previousTimelineIndex : null,
        wasPending,
        previousSortMode: project.sortMode,
        removedAt: new Date().toISOString(),
      };
      project.timelineOrder = project.timelineOrder.filter((id) => id !== assetId);
      project.pendingAssetIds = project.pendingAssetIds.filter((id) => id !== assetId);
      project.excludedMainAssetIds.push(assetId);
      project.recentMainRemovals = [...project.recentMainRemovals.filter((item) => item.assetId !== assetId), record];
      this.bumpTimeline(project);
      this.syncTimelineSubtitles(previous, project, ["MAIN"]);
    });
  }

  async restoreMainAsset(assetId: string): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      const record = project.recentMainRemovals.find((item) => item.assetId === assetId);
      if (
        !record ||
        !project.excludedMainAssetIds.includes(assetId) ||
        !project.sources.some((asset) => asset.id === assetId)
      )
        throw new Error("找不到可恢復的正片素材。");
      project.excludedMainAssetIds = project.excludedMainAssetIds.filter((id) => id !== assetId);
      project.recentMainRemovals = project.recentMainRemovals.filter((item) => item.assetId !== assetId);
      if (record.wasPending) project.pendingAssetIds.push(assetId);
      else {
        const index = Math.max(
          0,
          Math.min(project.timelineOrder.length, record.previousTimelineIndex ?? project.timelineOrder.length),
        );
        project.timelineOrder.splice(index, 0, assetId);
        project.sortMode = record.previousSortMode;
      }
      this.bumpTimeline(project);
      this.syncTimelineSubtitles(previous, project, ["MAIN"]);
    });
  }

  async setIntroSegments(segments: IntroSuggestion[]): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      if (!Array.isArray(segments)) throw new Error("片頭片段格式無效。");
      const normalized = this.validateIntroSegments(project, segments).filter(
        (item) => !project.introExcludedSegmentIds.includes(item.id),
      );
      if (new Set(normalized.map((item) => item.id)).size !== normalized.length) throw new Error("片頭片段不可重複。");
      if (JSON.stringify(project.introSegments) === JSON.stringify(normalized)) return;
      project.introSegments = normalized;
      this.bumpTimeline(project, "INTRO");
      this.syncTimelineSubtitles(previous, project, ["INTRO"]);
    });
  }

  async setIntroTargetDuration(durationMs: number): Promise<ProjectManifest> {
    return this.mutate((project) => {
      project.introTargetDurationMs = normalizeIntroTargetDuration(durationMs);
      this.bumpTimeline(project, "INTRO");
    });
  }

  async setIntroSegmentMaxDuration(durationMs: number): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      const maximumMs = normalizeIntroSegmentMaxDuration(durationMs);
      const balanced = balanceIntroSegments(
        project.introSegments,
        project.sources,
        project.introTargetDurationMs,
        maximumMs,
      );
      const rangesChanged = balanced.some(
        (segment, index) =>
          segment.inMs !== project.introSegments[index]?.inMs || segment.outMs !== project.introSegments[index]?.outMs,
      );
      project.introSegmentMaxDurationMs = maximumMs;
      project.introSegments = balanced;
      if (rangesChanged) {
        this.bumpTimeline(project, "INTRO");
        this.syncTimelineSubtitles(previous, project, ["INTRO"]);
      }
    });
  }

  async setProjectColorSettings(settings: ProjectColorSettings): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = project.colorSettings;
      const next = normalizeProjectColorSettings(settings);
      if (previous.introPresetId === next.introPresetId && previous.applyToMain === next.applyToMain) return;
      project.colorSettings = next;
      // Removing a previously applied Main colour effect is also a visual edit.
      this.bumpTimeline(project, previous.applyToMain || next.applyToMain ? "BOTH" : "INTRO");
    });
  }

  async setWatermarkSettings(settings: WatermarkSettings): Promise<ProjectManifest> {
    return this.mutate((project) => {
      project.watermarkSettings = normalizeWatermarkSettings(settings);
    });
  }

  async setShortsFraming(framing: ShortsFraming): Promise<ProjectManifest> {
    return this.mutate((project) => {
      project.shortsFraming = normalizeShortsFraming(framing);
    });
  }

  async removeIntroSegment(segmentId: string): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      const index = project.introSegments.findIndex((item) => item.id === segmentId);
      if (index < 0) throw new Error("找不到要從片頭移除的區段。");
      const record: RemovedIntroSegment = {
        segment: clone(project.introSegments[index]),
        previousIndex: index,
        removedAt: new Date().toISOString(),
      };
      project.introSegments.splice(index, 1);
      if (!project.introExcludedSegmentIds.includes(segmentId)) project.introExcludedSegmentIds.push(segmentId);
      project.recentIntroRemovals = [
        ...project.recentIntroRemovals.filter((item) => item.segment.id !== segmentId),
        record,
      ];
      this.bumpTimeline(project, "INTRO");
      this.syncTimelineSubtitles(previous, project, ["INTRO"]);
    });
  }

  async restoreIntroSegment(segmentId: string): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      const record = project.recentIntroRemovals.find((item) => item.segment.id === segmentId);
      if (!record || !project.sources.some((asset) => asset.id === record.segment.assetId))
        throw new Error("找不到可恢復的片頭區段。");
      const [segment] = this.validateIntroSegments(project, [record.segment]);
      project.introExcludedSegmentIds = project.introExcludedSegmentIds.filter((id) => id !== segmentId);
      project.recentIntroRemovals = project.recentIntroRemovals.filter((item) => item.segment.id !== segmentId);
      if (!project.introSegments.some((item) => item.id === segmentId)) {
        project.introSegments.splice(
          Math.max(0, Math.min(project.introSegments.length, record.previousIndex)),
          0,
          segment,
        );
      }
      this.bumpTimeline(project, "INTRO");
      this.syncTimelineSubtitles(previous, project, ["INTRO"]);
    });
  }

  async setPreviewRange(assetId: string, inMs: number, outMs: number): Promise<PreviewRangeUpdateResult> {
    let result!: Omit<PreviewRangeUpdateResult, "project">;
    const project = await this.mutate((project) => {
      const previous = clone(project);
      const index = project.sources.findIndex((item) => item.id === assetId);
      if (index < 0) throw new Error("找不到來源項目。");
      const asset = project.sources[index];
      const durationMs = asset.mediaInfo?.durationMs;
      if (asset.kind !== "VIDEO" || !durationMs) throw new Error("影片時長尚未就緒，無法設定起點與停止點。");
      const normalizedIn = Math.round(inMs);
      const normalizedOut = Math.round(outMs);
      if (
        !Number.isFinite(inMs) ||
        !Number.isFinite(outMs) ||
        normalizedIn < 0 ||
        normalizedOut > durationMs ||
        normalizedOut - normalizedIn < 100
      )
        throw new Error("裁切範圍必須位於影片內，且至少保留 0.1 秒。");
      const previewRange = { inMs: normalizedIn, outMs: normalizedOut };
      // One volume for the whole clip stays that way when the clip gets longer or shorter.
      const [volume, ...others] = asset.volumeSegments ?? [];
      const previousRange = asset.previewRange ?? { inMs: 0, outMs: durationMs };
      const clipped =
        volume && !others.length && volume.startMs <= previousRange.inMs && volume.endMs >= previousRange.outMs
          ? { segments: [{ ...volume, startMs: normalizedIn, endMs: normalizedOut }], adjustedCount: 0 }
          : clipVolumeSegments(asset.volumeSegments ?? [], previewRange);
      const clippedExclusions = clipMainExclusionRanges(asset.mainExclusionRanges ?? [], previewRange);
      const clippedZooms = clipZoomSegments(asset.zoomSegments ?? [], previewRange);
      const updated = {
        ...asset,
        previewRange,
        volumeSegments: clipped.segments,
        mainExclusionRanges: clippedExclusions.ranges,
        zoomSegments: clippedZooms.segments,
      };
      const nextSources = project.sources.map((item, itemIndex) => (itemIndex === index ? updated : item));
      for (const insertion of project.mediaInsertions.filter((item) => item.anchorVideoAssetId === asset.id)) {
        validateMediaInsertion(insertion, nextSources, project.mediaInsertions, insertion.id);
      }
      project.sources[index] = updated;
      result = {
        asset: clone(updated),
        adjustedVolumeSegmentCount: clipped.adjustedCount,
        adjustedMainExclusionRangeCount: clippedExclusions.adjustedCount,
        adjustedZoomSegmentCount: clippedZooms.adjustedCount,
      };
      this.bumpTimeline(project, "BOTH");
      this.syncTimelineSubtitles(previous, project, ["MAIN", "INTRO"]);
    });
    return { ...result, project };
  }

  async setImageDuration(assetId: string, durationMs: number): Promise<ImageDurationUpdateResult> {
    let updated!: SourceAsset;
    const project = await this.mutate((project) => {
      const previous = clone(project);
      const index = project.sources.findIndex((item) => item.id === assetId);
      if (index < 0) throw new Error("找不到來源項目。");
      const asset = project.sources[index];
      if (asset.kind !== "IMAGE") throw new Error("只有照片可以設定顯示時間。");
      updated = { ...asset, imageDurationMs: validateImageDurationMs(durationMs) };
      if (updated.imageDurationMs === asset.imageDurationMs) return;
      project.sources[index] = updated;
      // Main photo insertions use the source's global duration, including on
      // manifest migration. Keep every live occurrence consistent with it.
      project.mediaInsertions = project.mediaInsertions.map((item) =>
        item.insertedAssetId === assetId ? { ...item, sourceInMs: 0, sourceOutMs: updated.imageDurationMs! } : item,
      );
      this.bumpTimeline(project, "BOTH");
      this.syncTimelineSubtitles(previous, project, ["MAIN", "INTRO"]);
    });
    return { asset: clone(updated), project };
  }

  async setPhotoSoundEnabled(assetId: string, enabled: boolean): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (typeof enabled !== "boolean") throw new Error("相機快門音效設定無效。");
      const index = project.sources.findIndex((item) => item.id === assetId);
      if (index < 0 || project.sources[index].kind !== "IMAGE") throw new Error("只有照片可以設定相機快門音效。");
      project.sources[index] = { ...project.sources[index], photoSoundEnabled: enabled };
      this.bumpTimeline(project);
    });
  }

  async setDubWithBgm(assetId: string, enabled: boolean): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (typeof enabled !== "boolean") throw new Error("無聲配音設定無效。");
      const index = project.sources.findIndex((item) => item.id === assetId);
      if (index < 0 || project.sources[index].kind !== "VIDEO") throw new Error("只有影片可以設定無聲配音。");
      project.sources[index] = { ...project.sources[index], dubWithBgm: enabled };
    });
  }

  async setMainAudioGates(assetId: string, gates: AudioTrackGates): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const index = project.sources.findIndex((item) => item.id === assetId);
      if (index < 0 || !project.timelineOrder.includes(assetId)) throw new Error("找不到正片片段。");
      project.sources[index] = { ...project.sources[index], mainAudioGates: normalizeAudioTrackGates(gates) };
    });
  }

  async setMainStartCue(settings: MainStartCueSettings): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (!settings || typeof settings.enabled !== "boolean" || !Number.isFinite(settings.durationMs))
        throw new Error("正片開始提示音設定無效。");
      project.mainStartCue = {
        enabled: settings.enabled,
        durationMs: Math.max(100, Math.min(3_000, Math.round(settings.durationMs))),
      };
    });
  }

  /** Sound only: the timeline revision stays, so confirmed subtitles do not go back for review. */
  async setPhotoSoundDelay(delayMs: number): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > MAX_PHOTO_SOUND_DELAY_MS)
        throw new Error("拍照音效的延後時間須為 0–1.5 秒。");
      const rounded = Math.round(delayMs);
      if (rounded) project.photoSoundDelayMs = rounded;
      else delete project.photoSoundDelayMs;
    });
  }

  async addMediaInsertion(
    anchorVideoAssetId: string,
    insertedAssetId: string,
    atMs: number,
    sourceRange?: PreviewRange,
  ): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      if (!project.timelineOrder.includes(anchorVideoAssetId)) throw new Error("素材只能安插到目前正片順序中的影片。");
      const inserted = project.sources.find((item) => item.id === insertedAssetId);
      if (!inserted) throw new Error("找不到要安插的素材。");
      const existingOccurrence = project.mediaInsertions.find((item) => item.insertedAssetId === insertedAssetId);
      const currentTimelineIndex = project.timelineOrder.indexOf(insertedAssetId);
      const currentPendingIndex = project.pendingAssetIds.indexOf(insertedAssetId);
      if (
        (!existingOccurrence && currentTimelineIndex < 0 && currentPendingIndex < 0) ||
        project.excludedMainAssetIds.includes(insertedAssetId)
      )
        throw new Error("請先把照片或影片加入正片或待決定清單，再設定影片內安插時間。");
      const previousPlacement =
        existingOccurrence?.previousPlacement ??
        (currentTimelineIndex >= 0 ? ("TIMELINE" as const) : ("PENDING" as const));
      const previousTimelineIndex =
        existingOccurrence?.previousTimelineIndex ??
        (previousPlacement === "TIMELINE"
          ? this.virtualTimelineOrder(project).indexOf(insertedAssetId)
          : project.timelineOrder.length);
      const defaultRange =
        inserted.kind === "IMAGE"
          ? { inMs: 0, outMs: imageDurationMs(inserted) }
          : (inserted.previewRange ?? { inMs: 0, outMs: inserted.mediaInfo?.durationMs ?? 0 });
      const normalized = validateMediaInsertion(
        {
          anchorVideoAssetId,
          insertedAssetId,
          atMs,
          sourceInMs: sourceRange?.inMs ?? defaultRange.inMs,
          sourceOutMs: sourceRange?.outMs ?? defaultRange.outMs,
        },
        project.sources,
        project.mediaInsertions,
      );
      if (!existingOccurrence) {
        if (previousPlacement === "TIMELINE") project.timelineOrder.splice(currentTimelineIndex, 1);
        else project.pendingAssetIds.splice(currentPendingIndex, 1);
      }
      project.mediaInsertions.push({
        id: randomUUID(),
        anchorVideoAssetId,
        insertedAssetId,
        ...normalized,
        sequenceIndex: project.mediaInsertions.filter((item) => item.anchorVideoAssetId === anchorVideoAssetId).length,
        previousPlacement,
        previousTimelineIndex,
        previousPendingIndex:
          previousPlacement === "PENDING"
            ? (existingOccurrence?.previousPendingIndex ??
              this.virtualPendingOrder(project, insertedAssetId, currentPendingIndex))
            : undefined,
        createdAt: new Date().toISOString(),
        insertionAudio: defaultInsertionAudioSettings(inserted.kind, inserted.photoSoundEnabled !== false),
      });
      project.sortMode = "MANUAL_ORDER";
      this.bumpTimeline(project);
      this.syncTimelineSubtitles(previous, project, ["MAIN"]);
    });
  }

  async updateMediaInsertion(insertionId: string, atMs: number, sourceRange: PreviewRange): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      const index = project.mediaInsertions.findIndex((item) => item.id === insertionId);
      if (index < 0) throw new Error("找不到素材安插設定。");
      const current = project.mediaInsertions[index];
      const normalized = validateMediaInsertion(
        { ...current, atMs, sourceInMs: sourceRange.inMs, sourceOutMs: sourceRange.outMs },
        project.sources,
        project.mediaInsertions,
        current.id,
      );
      project.mediaInsertions[index] = { ...current, ...normalized };
      this.bumpTimeline(project);
      this.syncTimelineSubtitles(previous, project, ["MAIN"]);
    });
  }

  async setInsertionAudio(
    scope: InsertionAudioScope,
    instanceId: string,
    settings: InsertionAudioSettings,
  ): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const validTrackIds = new Set(project.bgmTracks.map((track) => track.id));
      if (scope === "MAIN") {
        const index = project.mediaInsertions.findIndex((item) => item.id === instanceId);
        if (index < 0) throw new Error("找不到正片安插素材。");
        const asset = project.sources.find((item) => item.id === project.mediaInsertions[index].insertedAssetId);
        if (!asset) throw new Error("找不到正片安插素材來源。");
        project.mediaInsertions[index] = {
          ...project.mediaInsertions[index],
          insertionAudio: normalizeInsertionAudioSettings(settings, asset.kind, validTrackIds),
        };
        return;
      }
      if (scope !== "INTRO") throw new Error("安插素材音訊範圍無效。");
      const index = project.introSegments.findIndex((item) => item.id === instanceId);
      if (index < 0) throw new Error("找不到片頭素材。");
      const asset = project.sources.find((item) => item.id === project.introSegments[index].assetId);
      if (!asset) throw new Error("找不到片頭素材來源。");
      project.introSegments[index] = {
        ...project.introSegments[index],
        insertionAudio: normalizeInsertionAudioSettings(settings, asset.kind, validTrackIds),
      };
    });
  }

  async removeMediaInsertion(insertionId: string): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      const index = project.mediaInsertions.findIndex((item) => item.id === insertionId);
      if (index < 0) throw new Error("找不到素材安插設定。");
      const [insertion] = project.mediaInsertions.splice(index, 1);
      if (
        !project.timelineOrder.includes(insertion.insertedAssetId) &&
        !project.pendingAssetIds.includes(insertion.insertedAssetId) &&
        !project.excludedMainAssetIds.includes(insertion.insertedAssetId) &&
        !project.mediaInsertions.some((item) => item.insertedAssetId === insertion.insertedAssetId)
      ) {
        if (insertion.previousPlacement === "PENDING") {
          const previousIndex = insertion.previousPendingIndex ?? project.pendingAssetIds.length;
          const stillHiddenBefore = new Set(
            project.mediaInsertions
              .filter(
                (item) =>
                  item.previousPlacement === "PENDING" &&
                  item.previousPendingIndex !== undefined &&
                  item.previousPendingIndex < previousIndex,
              )
              .map((item) => item.insertedAssetId),
          ).size;
          const restoreIndex = Math.max(0, Math.min(project.pendingAssetIds.length, previousIndex - stillHiddenBefore));
          project.pendingAssetIds.splice(restoreIndex, 0, insertion.insertedAssetId);
        } else {
          const stillHiddenBefore = new Set(
            project.mediaInsertions
              .filter(
                (item) =>
                  item.previousPlacement !== "PENDING" && item.previousTimelineIndex < insertion.previousTimelineIndex,
              )
              .map((item) => item.insertedAssetId),
          ).size;
          const restoreIndex = insertion.previousTimelineIndex - stillHiddenBefore;
          project.timelineOrder.splice(
            Math.max(0, Math.min(project.timelineOrder.length, restoreIndex)),
            0,
            insertion.insertedAssetId,
          );
        }
      }
      this.resequenceMediaInsertions(project, insertion.anchorVideoAssetId);
      this.bumpTimeline(project);
      this.syncTimelineSubtitles(previous, project, ["MAIN"]);
    });
  }

  async moveMediaInsertion(insertionId: string, toIndex: number): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      const insertion = project.mediaInsertions.find((item) => item.id === insertionId);
      if (!insertion) throw new Error("找不到素材安插設定。");
      const siblings = project.mediaInsertions
        .filter((item) => item.anchorVideoAssetId === insertion.anchorVideoAssetId)
        .sort(
          (left, right) =>
            left.atMs - right.atMs ||
            left.sequenceIndex - right.sequenceIndex ||
            left.createdAt.localeCompare(right.createdAt),
        );
      const fromIndex = siblings.findIndex((item) => item.id === insertionId);
      if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= siblings.length)
        throw new Error("安插素材順序超出範圍。");
      const [moved] = siblings.splice(fromIndex, 1);
      siblings.splice(toIndex, 0, moved);
      siblings.forEach((item, index) => {
        const projectIndex = project.mediaInsertions.findIndex((candidate) => candidate.id === item.id);
        project.mediaInsertions[projectIndex] = { ...item, sequenceIndex: index };
      });
      this.bumpTimeline(project);
      this.syncTimelineSubtitles(previous, project, ["MAIN"]);
    });
  }

  async setVolumeSegments(assetId: string, segments: VolumeSegment[]): Promise<SourceAsset> {
    let updated!: SourceAsset;
    await this.mutate((project) => {
      const index = project.sources.findIndex((item) => item.id === assetId);
      if (index < 0) throw new Error("找不到來源項目。");
      const asset = project.sources[index];
      const durationMs = asset.mediaInfo?.durationMs;
      if (asset.kind !== "VIDEO" || !durationMs) throw new Error("影片時長尚未就緒，無法設定音量區段。");
      updated = {
        ...asset,
        volumeSegments: validateVolumeSegments(segments, asset.previewRange ?? { inMs: 0, outMs: durationMs }),
      };
      project.sources[index] = updated;
    });
    return clone(updated);
  }

  async setMainExclusionRanges(assetId: string, ranges: MainExclusionRange[]): Promise<MainExclusionRangeUpdateResult> {
    let updated!: SourceAsset;
    let mergedRangeCount = 0;
    const project = await this.mutate((project) => {
      const previous = clone(project);
      const index = project.sources.findIndex((item) => item.id === assetId);
      if (index < 0) throw new Error("找不到來源項目。");
      const asset = project.sources[index];
      const durationMs = asset.mediaInfo?.durationMs;
      if (asset.kind !== "VIDEO" || !durationMs) throw new Error("影片時長尚未就緒，無法設定正片排除區段。");
      const normalized = normalizeMainExclusionRanges(ranges, asset.previewRange ?? { inMs: 0, outMs: durationMs });
      mergedRangeCount = Math.max(0, ranges.length - normalized.length);
      updated = { ...asset, mainExclusionRanges: normalized };
      const nextSources = project.sources.map((item, itemIndex) => (itemIndex === index ? updated : item));
      for (const insertion of project.mediaInsertions.filter((item) => item.anchorVideoAssetId === asset.id)) {
        validateMediaInsertion(insertion, nextSources, project.mediaInsertions, insertion.id);
      }
      project.sources[index] = updated;
      this.bumpTimeline(project);
      this.syncTimelineSubtitles(previous, project, ["MAIN"]);
    });
    return { asset: clone(updated), mergedRangeCount, project };
  }

  async setZoomSegments(assetId: string, segments: ZoomSegment[]): Promise<ZoomSegmentUpdateResult> {
    let updated!: SourceAsset;
    const project = await this.mutate((project) => {
      const index = project.sources.findIndex((item) => item.id === assetId);
      if (index < 0) throw new Error("找不到來源項目。");
      const asset = project.sources[index];
      const durationMs = asset.mediaInfo?.durationMs;
      if (asset.kind !== "VIDEO" || !durationMs) throw new Error("影片時長尚未就緒，無法設定局部放大區段。");
      updated = {
        ...asset,
        zoomSegments: validateZoomSegments(segments, asset.previewRange ?? { inMs: 0, outMs: durationMs }),
      };
      project.sources[index] = updated;
      this.bumpTimeline(project);
    });
    return { asset: clone(updated), project };
  }

  async placeAsset(assetId: string, placement: PlacementRequest): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      if (!project.sources.some((asset) => asset.id === assetId)) throw new Error("找不到待安插素材。");
      if (project.excludedMainAssetIds.includes(assetId)) throw new Error("素材已從正片移除，請先從最近移除區恢復。");
      if (!(["FRONT", "END", "BEFORE", "AFTER", "PENDING"] as const).includes(placement.action))
        throw new Error("安插位置選項無效。");
      project.timelineOrder = project.timelineOrder.filter((id) => id !== assetId);
      project.pendingAssetIds = project.pendingAssetIds.filter((id) => id !== assetId);
      if (placement.action === "PENDING") project.pendingAssetIds.push(assetId);
      else {
        let index = placement.action === "FRONT" ? 0 : project.timelineOrder.length;
        if (placement.action === "BEFORE" || placement.action === "AFTER") {
          const anchorIndex = project.timelineOrder.indexOf(placement.anchorAssetId ?? "");
          if (anchorIndex < 0) throw new Error("安插位置的參考素材不存在。");
          index = anchorIndex + (placement.action === "AFTER" ? 1 : 0);
        }
        project.timelineOrder.splice(index, 0, assetId);
        project.sortMode = "MANUAL_ORDER";
      }
      if (JSON.stringify(previous.timelineOrder) !== JSON.stringify(project.timelineOrder)) {
        this.bumpTimeline(project);
        this.syncTimelineSubtitles(previous, project, ["MAIN"]);
      }
      project.placementDecisions.push({
        assetId,
        action: placement.action,
        anchorAssetId: placement.anchorAssetId,
        decidedAt: new Date().toISOString(),
      });
    });
  }

  async moveTimelineAsset(assetId: string, toIndex: number): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      const fromIndex = project.timelineOrder.indexOf(assetId);
      if (fromIndex < 0) throw new Error("素材不在已排定順序中。");
      const normalized = Math.max(0, Math.min(project.timelineOrder.length - 1, Math.round(toIndex)));
      if (normalized === fromIndex) return;
      project.timelineOrder.splice(fromIndex, 1);
      project.timelineOrder.splice(normalized, 0, assetId);
      project.sortMode = "MANUAL_ORDER";
      this.bumpTimeline(project);
      this.syncTimelineSubtitles(previous, project, ["MAIN"]);
    });
  }

  /**
   * Uses the same file once more in the film. Without `splitAtMs` the clip is repeated with its settings; with it
   * (a time in the source video) the clip is cut in two and everything after the cut belongs to the new clip.
   * The copy is a source of its own, so trims, volume, order and undo work as for any other clip.
   */
  async copyTimelineAsset(assetId: string, splitAtMs?: number): Promise<ClipCopyResult> {
    const copyId = createHash("sha256").update(randomUUID()).digest("hex");
    const project = await this.mutate((project) => {
      const previous = clone(project);
      const index = project.sources.findIndex((item) => item.id === assetId);
      const position = project.timelineOrder.indexOf(assetId);
      if (index < 0 || position < 0) throw new Error("只能複製或分割已排在正片中的片段。");
      const asset = project.sources[index];
      const copy: SourceAsset = { ...clone(asset), id: copyId, addedAt: new Date().toISOString() };
      if (splitAtMs !== undefined) {
        const durationMs = asset.mediaInfo?.durationMs;
        if (asset.kind !== "VIDEO" || !durationMs) throw new Error("影片時長尚未就緒，無法分割。");
        const cut = Math.round(splitAtMs);
        const range = asset.previewRange ?? { inMs: 0, outMs: durationMs };
        if (!Number.isFinite(splitAtMs) || cut <= range.inMs || cut >= range.outMs)
          throw new Error("分割點必須在這個片段使用的範圍內。");
        const part = (source: SourceAsset, previewRange: PreviewRange): SourceAsset => ({
          ...source,
          previewRange,
          volumeSegments: clipVolumeSegments(source.volumeSegments ?? [], previewRange).segments,
          mainExclusionRanges: clipMainExclusionRanges(source.mainExclusionRanges ?? [], previewRange).ranges,
          zoomSegments: clipZoomSegments(source.zoomSegments ?? [], previewRange).segments,
        });
        const first = part(asset, { inMs: range.inMs, outMs: cut });
        const second = part(copy, { inMs: cut, outMs: range.outMs });
        const transitionMs = (project.timelineTransitionSeconds ?? 0.3) * 1000;
        for (const half of [first, second])
          if (
            !retainedRangesForAsset(half).some((item) => !isTooShortForTransition(item.outMs - item.inMs, transitionMs))
          )
            throw new Error("分割點太靠近片段的頭或尾，分出來的一段會太短。");
        project.sources[index] = first;
        project.sources.splice(index + 1, 0, second);
        for (const insertion of project.mediaInsertions) {
          if (insertion.anchorVideoAssetId !== assetId) continue;
          if (insertion.atMs >= cut) insertion.anchorVideoAssetId = copyId;
          try {
            validateMediaInsertion(insertion, project.sources, project.mediaInsertions, insertion.id);
          } catch {
            throw new Error("分割點離安插的照片或影片太近，請至少相隔 0.75 秒。");
          }
        }
        this.resequenceMediaInsertions(project, assetId);
        this.resequenceMediaInsertions(project, copyId);
      } else project.sources.splice(index + 1, 0, copy);
      project.timelineOrder.splice(position + 1, 0, copyId);
      this.bumpTimeline(project);
      this.syncTimelineSubtitles(previous, project, ["MAIN"], (id, sourceMs) =>
        splitAtMs !== undefined && id === assetId && sourceMs >= Math.round(splitAtMs) ? copyId : id,
      );
    });
    return { project, assetId: copyId };
  }

  async setTimelineTransitionSeconds(seconds: TransitionDurationSec): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (seconds !== 0.3 && seconds !== 0.5 && seconds !== 0.7) throw new Error("疊化秒數無效。");
      if (project.timelineTransitionSeconds === seconds) return;
      const previous = clone(project);
      project.timelineTransitionSeconds = seconds;
      this.bumpTimeline(project, "BOTH");
      this.syncTimelineSubtitles(previous, project, ["MAIN", "INTRO"]);
    });
  }

  async setSortMode(sortMode: SortMode): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const previous = clone(project);
      project.sortMode = sortMode;
      if (sortMode !== "MANUAL_ORDER") {
        const placed = project.sources.filter((asset) => project.timelineOrder.includes(asset.id));
        project.timelineOrder = sortAssets(placed, sortMode).map((asset) => asset.id);
        this.bumpTimeline(project);
        this.syncTimelineSubtitles(previous, project, ["MAIN"]);
      }
    });
  }

  async addBgmTracks(tracks: BgmTrack[], context?: ProjectContext): Promise<ProjectManifest> {
    return this.mutate(
      (project) => {
        for (const track of tracks) project.bgmTracks.push(validateBgmTrack(track));
      },
      true,
      context,
    );
  }
  /** New imports append against the live timeline, not the snapshot captured before probing. */
  async appendImportedBgmTracks(
    tracks: BgmTrack[],
    context?: ProjectContext,
    signal?: AbortSignal,
  ): Promise<{ project: ProjectManifest; addedCount: number; restoredUseCount: number; duplicateUrls: string[] }> {
    let addedCount = 0;
    let restoredUseCount = 0;
    const duplicateUrls: string[] = [];
    const project = await this.mutate(
      (draft) => {
        let cursor = draft.bgmTracks.reduce((max, track) => Math.max(max, track.timelineOutMs), 0);
        const existingUrls = new Set(draft.bgmTracks.map((track) => track.sourceUrl).filter(Boolean));
        for (const track of tracks) {
          if (track.sourceUrl && existingUrls.has(track.sourceUrl)) {
            duplicateUrls.push(track.sourceUrl);
            continue;
          }
          const span = track.sourceOutMs - track.sourceInMs;
          draft.bgmTracks.push(validateBgmTrack({ ...track, timelineInMs: cursor, timelineOutMs: cursor + span }));
          cursor += span;
          if (track.sourceUrl) existingUrls.add(track.sourceUrl);
          restoredUseCount += restoreBgmUses(draft, track);
          addedCount++;
        }
      },
      true,
      context,
      signal,
    );
    return { project, addedCount, restoredUseCount, duplicateUrls };
  }

  async resolveBgmTrack(
    trackId: string,
    resolved: BgmTrack,
    context?: ProjectContext,
    signal?: AbortSignal,
  ): Promise<ProjectManifest> {
    return this.mutate(
      (project) => {
        const index = project.bgmTracks.findIndex((track) => track.id === trackId);
        if (index < 0) throw new Error("找不到待補音檔的 YouTube 配樂參考。");
        if (project.bgmTracks[index].resolutionStatus !== "NEEDS_LOCAL_FILE")
          throw new Error("這個配樂項目已經有可用的本機音檔。");
        project.bgmTracks[index] = validateBgmTrack({
          ...resolved,
          id: trackId,
          sourceUrl: project.bgmTracks[index].sourceUrl,
          rightsConfirmed: true,
        });
        let cursor = 0;
        for (const track of project.bgmTracks) {
          if (track.resolutionStatus === "NEEDS_LOCAL_FILE") {
            track.timelineInMs = cursor;
            track.timelineOutMs = cursor;
            continue;
          }
          const span = track.sourceOutMs - track.sourceInMs;
          track.timelineInMs = cursor;
          track.timelineOutMs = cursor + span;
          cursor += span;
        }
      },
      true,
      context,
      signal,
    );
  }
  async updateBgmTrack(track: BgmTrack): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const index = project.bgmTracks.findIndex((item) => item.id === track.id);
      if (index < 0) throw new Error("找不到配樂項目。");
      const existing = project.bgmTracks[index];
      project.bgmTracks[index] = validateBgmTrack({
        ...existing,
        sourceInMs: track.sourceInMs,
        sourceOutMs: track.sourceOutMs,
        timelineInMs: track.timelineInMs,
        timelineOutMs: track.timelineOutMs,
        fadeInMs: track.fadeInMs,
        fadeOutMs: track.fadeOutMs,
        volumePercent: track.volumePercent,
      });
    });
  }
  async removeBgmTrack(trackId: string): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const removed = project.bgmTracks.find((track) => track.id === trackId);
      project.bgmTracks = project.bgmTracks.filter((track) => track.id !== trackId);
      // Clear references in the same history transaction as the deletion, not on the next reopen.
      const usedByInstanceIds: string[] = [];
      for (const occurrence of clipsWithOwnMusic(project)) {
        if (occurrence.insertionAudio?.bgmTrackId !== trackId) continue;
        occurrence.insertionAudio = { ...occurrence.insertionAudio, bgmTrackId: undefined };
        usedByInstanceIds.push(occurrence.id);
      }
      if (removed && usedByInstanceIds.length) {
        const { fileName, sizeBytes } = removed;
        project.recentBgmRemovals = [...(project.recentBgmRemovals ?? []), { fileName, sizeBytes, usedByInstanceIds }];
      }
    });
  }
  async moveBgmTrack(trackId: string, toIndex: number): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const fromIndex = project.bgmTracks.findIndex((track) => track.id === trackId);
      if (fromIndex < 0) throw new Error("找不到配樂項目。");
      const [track] = project.bgmTracks.splice(fromIndex, 1);
      project.bgmTracks.splice(Math.max(0, Math.min(project.bgmTracks.length, Math.round(toIndex))), 0, track);
      let cursor = 0;
      for (const item of project.bgmTracks) {
        item.timelineInMs = cursor;
        if (item.resolutionStatus === "NEEDS_LOCAL_FILE") {
          item.timelineOutMs = cursor;
          continue;
        }
        item.timelineOutMs = cursor + item.sourceOutMs - item.sourceInMs;
        cursor = item.timelineOutMs;
      }
    });
  }
  async sequenceBgmTracks(): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (project.bgmTracks.some((track) => track.resolutionStatus === "NEEDS_LOCAL_FILE"))
        throw new Error("仍有 YouTube 參考尚未指定自有或已授權的本機 MP3，無法連續排列。");
      let cursor = 0;
      for (const track of project.bgmTracks) {
        const span = track.sourceOutMs - track.sourceInMs;
        track.timelineInMs = cursor;
        track.timelineOutMs = cursor + span;
        cursor += span;
      }
    });
  }
  async setSourceAudioVolume(volumePercent: number): Promise<ProjectManifest> {
    return this.mutate((project) => {
      project.sourceAudioVolumePercent = validatePercent(volumePercent, "素材原音音量");
    });
  }
  async setSubtitleCues(
    cues: SubtitleCue[] | ((project: ProjectManifest) => SubtitleCue[]),
    expectedToken?: string,
  ): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (expectedToken !== undefined && expectedToken !== projectSubtitleSnapshotToken(project))
        throw new Error("字幕或時間線已有新版，請重新開啟字幕審核後再儲存。");
      const normalized = validateSubtitleCues(typeof cues === "function" ? cues(project) : cues);
      const mainDurationMs = buildTimelinePlan(project).durationMs;
      const introDurationMs = buildTimelinePlan({ ...project, timelineOrder: [] }, { includeIntro: true }).durationMs;
      if (
        normalized.some((cue) =>
          cue.timelineScope === "INTRO" ? cue.endMs > introDurationMs : cue.endMs > mainDurationMs,
        )
      )
        throw new Error("字幕時間超出目前影片或所選片頭總時間，請調整 cue 或先完成影片順序。");
      const previousByScope = (scope: SubtitleTimelineScope) =>
        project.subtitleCues.filter((cue) => (cue.timelineScope ?? "MAIN") === scope);
      const nextByScope = (scope: SubtitleTimelineScope) =>
        normalized.filter((cue) => (cue.timelineScope ?? "MAIN") === scope);
      const mainChanged = JSON.stringify(previousByScope("MAIN")) !== JSON.stringify(nextByScope("MAIN"));
      const introChanged = JSON.stringify(previousByScope("INTRO")) !== JSON.stringify(nextByScope("INTRO"));
      project.subtitleCues = normalized;
      project.subtitleTimelineRevision = project.timelineRevision;
      if (mainChanged) project.mainSubtitleReviewRevision = project.mainTimelineRevision ?? project.timelineRevision;
      if (introChanged) project.introSubtitleReviewRevision = project.introTimelineRevision ?? project.timelineRevision;
    });
  }

  async forceSubtitleReReview(scopes: SubtitleTimelineScope[]): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (
        !Array.isArray(scopes) ||
        scopes.length < 1 ||
        scopes.some((scope) => scope !== "INTRO" && scope !== "MAIN")
      ) {
        throw new Error("強制重新校對至少需要選擇片頭或正片。");
      }
      const selected = new Set(scopes);
      const affected = project.subtitleCues.filter(
        (cue) => selected.has(cue.timelineScope ?? "MAIN") && cue.reviewStatus !== "REJECTED",
      );
      if (!affected.length) throw new Error("目前選取範圍沒有可重新校對的字幕。");
      // Re-derive every selected cue against the canonical current Intro/Main
      // plan before starting the human picture review. This refreshes missing
      // source anchors and respects the currently selected dissolve duration.
      project.subtitleCues = syncSubtitlesToTimeline(project, project, scopes).cues;
      const warning = "已由使用者強制重新校對；請逐筆播放確認畫面、字幕文字與頭尾時間。";
      project.subtitleCues = project.subtitleCues.map((cue) =>
        selected.has(cue.timelineScope ?? "MAIN") && cue.reviewStatus !== "REJECTED"
          ? { ...cue, reviewStatus: "DRAFT", aiWarnings: [...new Set([...(cue.aiWarnings ?? []), warning])] }
          : cue,
      );
      if (selected.has("MAIN"))
        project.mainSubtitleReviewRevision = (project.mainTimelineRevision ?? project.timelineRevision) - 1;
      if (selected.has("INTRO"))
        project.introSubtitleReviewRevision = (project.introTimelineRevision ?? project.timelineRevision) - 1;
      project.subtitleTimelineRevision = Math.min(
        project.mainSubtitleReviewRevision ?? project.timelineRevision,
        project.introSubtitleReviewRevision ?? project.timelineRevision,
      );
    });
  }

  async replaceAiSubtitleDrafts(
    cues: SubtitleCue[],
    scopes: SubtitleTimelineScope[] = ["MAIN"],
    mode: "FILL_BLANKS" | "REPLACE_AI_SCOPE" | "PRESERVE_USER_EDITED" = "FILL_BLANKS",
  ): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (
        !Array.isArray(cues) ||
        cues.some(
          (cue) =>
            (cue.reviewStatus !== "DRAFT" && cue.reviewStatus !== "CONFIRMED") ||
            (cue.origin !== "AI_SPEECH" && cue.origin !== "AI_VISUAL"),
        )
      )
        throw new Error("AI 字幕格式無效。");
      const selectedScopes = new Set(scopes);
      if (!["FILL_BLANKS", "REPLACE_AI_SCOPE", "PRESERVE_USER_EDITED"].includes(mode))
        throw new Error("AI 字幕重生模式無效。");
      const preserved = project.subtitleCues.filter((cue) => {
        if (!selectedScopes.has(cue.timelineScope ?? "MAIN")) return true;
        // Manual/imported cues and explicitly edited cues are always protected.
        const isHuman = cue.userEdited === true || cue.origin === "MANUAL" || cue.origin === "IMPORTED_SRT";
        if (isHuman) return true;
        if (mode === "REPLACE_AI_SCOPE") return false;
        // Fill blanks and preserve-user-edited keep confirmed AI cues. Draft AI
        // cues are replaced by the new pass so stale suggestions do not linger.
        return (cue.reviewStatus ?? "CONFIRMED") === "CONFIRMED";
      });
      const normalized = validateSubtitleCues([...preserved, ...cues]);
      const mainDurationMs = buildTimelinePlan(project).durationMs;
      const introDurationMs = buildTimelinePlan({ ...project, timelineOrder: [] }, { includeIntro: true }).durationMs;
      if (
        normalized.some((cue) =>
          cue.timelineScope === "INTRO" ? cue.endMs > introDurationMs : cue.endMs > mainDurationMs,
        )
      )
        throw new Error("AI 字幕時間超出所選片頭或正片總時間。");
      project.subtitleCues = normalized;
      project.subtitleTimelineRevision = project.timelineRevision;
    });
  }

  async setAiStoryContext(context: AiStoryContext): Promise<ProjectManifest> {
    return this.mutate((project) => {
      const normalized = normalizeAiStoryContext(context);
      if (
        normalized.introBaseAssetId &&
        !project.sources.some((asset) => asset.id === normalized.introBaseAssetId && asset.kind === "VIDEO")
      )
        throw new Error("指定的片頭基底影片不存在或不是影片。");
      project.aiStoryContext = normalized;
    });
  }

  async setAiPublishAssets(
    assets: AiPublishAssets,
    validateCommit?: (project: ProjectManifest) => void,
  ): Promise<ProjectManifest> {
    return this.mutate((project) => {
      // Validate the generator snapshot inside the serialized write, not merely before enqueueing.
      validateCommit?.(project);
      if (
        !assets ||
        typeof assets !== "object" ||
        !Array.isArray(assets.titles) ||
        !Array.isArray(assets.thumbnails) ||
        !Array.isArray(assets.chapters)
      )
        throw new Error("AI 發布素材格式無效。");
      if (
        assets.titles.length > 5 ||
        assets.titles.some(
          (title) =>
            !title ||
            typeof title.text !== "string" ||
            !title.text.trim() ||
            youtubeTextLength(title.text.trim()) > 100,
        )
      )
        throw new Error("YouTube 標題候選必須為 1–5 筆，且每筆不可超過 100 字元。");
      if (
        assets.thumbnails.length > 3 ||
        assets.thumbnails.some(
          (thumbnail) =>
            !project.sources.some((source) => source.id === thumbnail.assetId) ||
            !Number.isFinite(thumbnail.sourceTimeMs) ||
            thumbnail.sourceTimeMs < 0,
        )
      )
        throw new Error("縮圖候選必須綁定現有來源素材與有效時間碼。");
      const durationMs = buildTimelinePlan(project).durationMs;
      if (assets.chapters.length && !isValidYoutubeChapterSet(assets.chapters, durationMs))
        throw new Error("章節不符合 YouTube 規則：第一段 00:00、至少三段、時間遞增且每段至少 10 秒。");
      if (
        typeof assets.description !== "string" ||
        assets.description.length > 5_000 ||
        !assets.topicSnapshot ||
        typeof assets.topicSnapshot.topic !== "string"
      )
        throw new Error("AI 發布說明或主題快照格式無效。");
      project.aiPublishAssets = structuredClone(assets);
    }, false);
  }

  async setMusicSuggestionResult(result: MusicSuggestionResult): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (!result || typeof result !== "object" || !Array.isArray(result.suggestions))
        throw new Error("AI 配樂建議格式無效。");
      project.musicSuggestionResult = structuredClone(result);
    }, false);
  }

  async setIntroAnalysisResult(result: IntroAnalysisResult): Promise<ProjectManifest> {
    return this.mutate((project) => {
      if (!result || typeof result !== "object" || !Array.isArray(result.suggestions))
        throw new Error("AI 片頭分析結果格式無效。");
      project.introAnalysisResult = structuredClone(result);
    }, false);
  }

  async undo(): Promise<ProjectManifest> {
    return this.restoreHistory("UNDO");
  }

  async redo(): Promise<ProjectManifest> {
    return this.restoreHistory("REDO");
  }

  private resequenceMediaInsertions(project: ProjectManifest, anchorVideoAssetId: string): void {
    project.mediaInsertions
      .filter((item) => item.anchorVideoAssetId === anchorVideoAssetId)
      .sort(
        (left, right) =>
          left.atMs - right.atMs ||
          left.sequenceIndex - right.sequenceIndex ||
          left.createdAt.localeCompare(right.createdAt),
      )
      .forEach((item, index) => {
        item.sequenceIndex = index;
      });
  }

  private virtualPendingOrder(project: ProjectManifest, assetId: string, visibleIndex: number): number {
    const order = [...project.pendingAssetIds];
    // The newly hidden asset was removed just before its occurrence is recorded.
    if (visibleIndex >= 0) order.splice(visibleIndex, 0, assetId);
    const restored = new Set(order);
    for (const insertion of project.mediaInsertions
      .filter((item) => item.previousPlacement === "PENDING" && item.previousPendingIndex !== undefined)
      .sort((left, right) => left.previousPendingIndex! - right.previousPendingIndex!)) {
      if (restored.has(insertion.insertedAssetId)) continue;
      restored.add(insertion.insertedAssetId);
      order.splice(Math.max(0, Math.min(order.length, insertion.previousPendingIndex!)), 0, insertion.insertedAssetId);
    }
    return Math.max(0, order.indexOf(assetId));
  }

  private virtualTimelineOrder(project: ProjectManifest): string[] {
    const order = [...project.timelineOrder];
    const restored = new Set(order);
    for (const insertion of project.mediaInsertions
      .filter((item) => item.previousPlacement !== "PENDING")
      .sort(
        (left, right) =>
          left.previousTimelineIndex - right.previousTimelineIndex || left.sequenceIndex - right.sequenceIndex,
      )) {
      // Several insertion occurrences hide only one top-level asset.
      if (restored.has(insertion.insertedAssetId)) continue;
      restored.add(insertion.insertedAssetId);
      order.splice(Math.max(0, Math.min(order.length, insertion.previousTimelineIndex)), 0, insertion.insertedAssetId);
    }
    return order;
  }

  private syncTimelineSubtitles(
    previous: ProjectManifest,
    project: ProjectManifest,
    scopes: SubtitleTimelineScope[],
    movedTo?: MovedSource,
  ): void {
    const result = syncSubtitlesToTimeline(previous, project, scopes, undefined, undefined, movedTo);
    project.subtitleCues = result.cues;
    if (scopes.includes("MAIN") && result.fullyMapped.MAIN)
      project.mainSubtitleReviewRevision = project.mainTimelineRevision ?? project.timelineRevision;
    if (scopes.includes("INTRO") && result.fullyMapped.INTRO)
      project.introSubtitleReviewRevision = project.introTimelineRevision ?? project.timelineRevision;
    if (
      (project.mainSubtitleReviewRevision ?? -1) === (project.mainTimelineRevision ?? project.timelineRevision) &&
      (project.introSubtitleReviewRevision ?? -1) === (project.introTimelineRevision ?? project.timelineRevision)
    ) {
      project.subtitleTimelineRevision = project.timelineRevision;
    }
  }

  private bumpTimeline(project: ProjectManifest, scope: "MAIN" | "INTRO" | "BOTH" = "MAIN"): void {
    project.timelineRevision += 1;
    const revision = project.timelineRevision;
    if (scope === "MAIN" || scope === "BOTH") project.mainTimelineRevision = revision;
    if (scope === "INTRO" || scope === "BOTH") project.introTimelineRevision = revision;
  }
  private emitChanged(previous: ProjectManifest, next: ProjectManifest, forcedSections?: ProjectChangeSection[]): void {
    const sectionKeys: Array<[ProjectChangeSection, string[]]> = [
      ["SOURCES", ["sources"]],
      [
        "MAIN_TIMELINE",
        [
          "timelineOrder",
          "pendingAssetIds",
          "excludedMainAssetIds",
          "mediaInsertions",
          "placementDecisions",
          "mainTimelineRevision",
        ],
      ],
      [
        "INTRO_TIMELINE",
        [
          "introSegments",
          "introTargetDurationMs",
          "introSegmentMaxDurationMs",
          "introExcludedSegmentIds",
          "introTimelineRevision",
        ],
      ],
      ["BGM", ["bgmTracks", "sourceAudioVolumePercent", "musicSuggestionResult"]],
      [
        "SUBTITLES",
        ["subtitleCues", "subtitleTimelineRevision", "mainSubtitleReviewRevision", "introSubtitleReviewRevision"],
      ],
      ["AI_CONTEXT", ["aiStoryContext", "introAnalysisResult", "aiPublishAssets"]],
      [
        "SETTINGS",
        ["colorSettings", "watermarkSettings", "shortsFraming", "audioMixPolicy", "mainStartCue", "photoSoundDelayMs"],
      ],
      ["OUTPUTS", []],
    ];
    const sections =
      forcedSections ??
      sectionKeys
        .filter(([, keys]) =>
          keys.some(
            (key) =>
              JSON.stringify((previous as unknown as Record<string, unknown>)[key]) !==
              JSON.stringify((next as unknown as Record<string, unknown>)[key]),
          ),
        )
        .map(([section]) => section);
    if (!sections.length) return;
    const event: ProjectChangedEvent = {
      projectId: next.id,
      generation: this.generation,
      revision: next.timelineRevision,
      updatedAt: next.updatedAt,
      changedSections: sections,
      project: clone(next),
      filePath: this.namedFilePath,
    };
    // The file and in-memory state are already committed. A subscriber must not
    // turn a successful edit into an error or prevent remaining listeners from updating.
    for (const listener of this.changeListeners) {
      try {
        listener(clone(event));
      } catch (error) {
        console.warn("專案變更通知失敗；已保留提交的專案。", error);
      }
    }
  }
  private validateIntroSegments(project: ProjectManifest, segments: IntroSuggestion[]): IntroSuggestion[] {
    if (!Array.isArray(segments) || segments.length > INTRO_MAX_SEGMENTS)
      throw new Error(`片頭最多只能保留 ${INTRO_MAX_SEGMENTS} 段。`);
    const normalized = segments.map((segment) => {
      const asset = project.sources.find((item) => item.id === segment?.assetId);
      if (!segment || typeof segment.id !== "string" || !segment.id || !asset)
        throw new Error("片頭片段包含不存在的影片或照片來源。");
      const inMs = Math.round(segment.inMs);
      const outMs = Math.round(segment.outMs);
      const durationMs = asset.kind === "IMAGE" ? undefined : asset.mediaInfo?.durationMs;
      const clipDurationMs = outMs - inMs;
      const invalidImageDuration = asset.kind === "IMAGE" && inMs !== 0;
      if (
        !Number.isFinite(segment.inMs) ||
        !Number.isFinite(segment.outMs) ||
        inMs < 0 ||
        clipDurationMs < INTRO_EDIT_MIN_SEGMENT_MS ||
        invalidImageDuration ||
        (durationMs !== undefined && outMs > durationMs + 50)
      ) {
        throw new Error(
          asset.kind === "IMAGE"
            ? `「${asset.fileName}」的片頭照片必須從 0:00 開始，且至少顯示 ${INTRO_EDIT_MIN_SEGMENT_MS / 1000} 秒。`
            : `「${asset.fileName}」的片頭選取範圍至少需要 ${INTRO_EDIT_MIN_SEGMENT_MS / 1000} 秒，且不可超出來源；3–22 秒只作建議提醒。`,
        );
      }
      return {
        ...segment,
        fileName: asset.fileName,
        inMs,
        outMs,
        origin: segment.origin === "MANUAL" ? ("MANUAL" as const) : ("AI" as const),
        score: Number.isFinite(segment.score) ? segment.score : 0,
        reasons: Array.isArray(segment.reasons)
          ? segment.reasons.filter((reason): reason is string => typeof reason === "string")
          : [],
        insertionAudio: normalizeInsertionAudioSettings(
          segment.insertionAudio,
          asset.kind,
          new Set(project.bgmTracks.map((track) => track.id)),
          asset.photoSoundEnabled !== false,
        ),
      };
    });
    return normalized;
  }
  private async mutate(
    mutator: (project: ProjectManifest) => void,
    recordHistory = true,
    context?: ProjectContext,
    signal?: AbortSignal,
    rebaseHistory?: (snapshot: ProjectManifest) => unknown,
    technical = false,
  ): Promise<ProjectManifest> {
    let result!: ProjectManifest;
    const operation = this.writeChain.then(async () => {
      // Re-validated here, inside the queue, so a project switch that finished first cannot receive this write.
      if (context && !this.isCurrentProjectContext(context)) throw new StaleProjectContextError();
      // Queued jobs can be cancelled after discovery/probing, while an earlier write owns the queue.
      // Entering the durable write is the transaction's point of no return.
      if (signal?.aborted) throw new DOMException("匯入已取消。", "AbortError");
      // History snapshots and `this.current` are immutable once stored (ADR-0071): the mutator edits a private
      // copy, then every subtree it left unchanged is swapped back to the stored reference.
      const previous = this.current;
      const draft = clone(previous);
      mutator(draft);
      // When a timeline edit invalidates its scope, stale CONFIRMED cues must
      // become real drafts before another caption edit advances reviewRevision.
      demoteStaleConfirmedCues(draft);
      draft.updatedAt = previous.updatedAt; // updatedAt alone is not a change
      const next = shareUnchanged(draft, previous);
      if (next === previous) {
        result = this.getProject();
        return;
      }
      next.updatedAt = new Date().toISOString();
      await this.persistProject(next);
      if (technical) this.technicalChange = { updatedAt: next.updatedAt, editVersion: this.getEditVersion() };
      if (recordHistory) {
        this.undoStack.push(previous);
        if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
        this.redoStack = [];
      } else if (rebaseHistory) {
        // Copy-on-write: the callback gets a shallow draft (own root and own `sources` array), never the shared
        // snapshot. It may reassign root fields and replace `sources` entries, but must not mutate nested objects
        // in place (a deep-frozen test enforces this). Deep-cloning 50 snapshots per probe patch cost ~10x more.
        const rebase = (snapshot: ProjectManifest): ProjectManifest => {
          const draft = { ...snapshot, sources: snapshot.sources.slice() };
          rebaseHistory(draft);
          return shareUnchanged(draft, snapshot);
        };
        this.undoStack = this.undoStack.map(rebase);
        this.redoStack = this.redoStack.map(rebase);
      }
      this.current = next;
      this.emitChanged(previous, next);
      result = this.getProject();
    });
    this.writeChain = operation.catch(() => undefined);
    await operation;
    return result;
  }

  private async restoreHistory(direction: "UNDO" | "REDO"): Promise<ProjectManifest> {
    let result!: ProjectManifest;
    const operation = this.writeChain.then(async () => {
      const source = direction === "UNDO" ? this.undoStack : this.redoStack;
      const destination = direction === "UNDO" ? this.redoStack : this.undoStack;
      const snapshot = source.pop();
      if (!snapshot) throw new Error(direction === "UNDO" ? "沒有可復原的上一步修改。" : "沒有可重做的下一步修改。");
      destination.push(this.current);
      if (destination.length > this.historyLimit) destination.shift();
      const restored = { ...snapshot, updatedAt: new Date().toISOString() };
      try {
        await this.persistProject(restored);
        const previous = this.getProject();
        this.current = restored;
        this.emitChanged(previous, restored);
        result = this.getProject();
      } catch (error) {
        destination.pop();
        source.push(snapshot);
        throw error;
      }
    });
    this.writeChain = operation.catch(() => undefined);
    await operation;
    return result;
  }

  private clearHistory(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  private async queueProjectFileOperation<T>(operation: () => Promise<T>): Promise<T> {
    let result!: T;
    const queued = this.writeChain.then(async () => {
      result = await operation();
    });
    this.writeChain = queued.catch(() => undefined);
    await queued;
    return result;
  }

  /** The app's mirrors and journal are not independently named projects. */
  private async assertExternalProjectPath(filePath: string): Promise<void> {
    const insideBackups = path.relative(this.backupRoot, path.resolve(filePath));
    if (insideBackups && !insideBackups.startsWith("..") && !path.isAbsolute(insideBackups))
      throw new Error("這是自動備份，請改用「檔案 → 從自動備份開啟…」，再另存成專案檔。");
    await assertOutputPathNotProtected(filePath, [
      { label: "內部專案清單", path: this.manifestPath },
      { label: "內部工作階段記錄", path: this.sessionPath },
      { label: "內部復原日誌", path: this.switchJournalPath },
    ]);
  }

  private async readProjectFile(
    filePath: string,
    allowBackup = false,
  ): Promise<{ project: ProjectManifest; backupPath?: string }> {
    if (!allowBackup) await this.assertExternalProjectPath(filePath);
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(filePath, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("找不到指定的專案檔。");
      throw new Error(`無法讀取專案檔：${error instanceof Error ? error.message : String(error)}`);
    }
    if (!looksLikeProject(parsed)) throw new Error("專案檔格式或 schema 不相容；目前專案未變更。");
    const project = migrateProject(parsed);
    demoteStaleConfirmedCues(project);
    await assertOutputPathNotProtected(filePath, protectedProjectPaths(project));
    const backupPath = await backupBeforeMigration(filePath, parsed.schemaVersion);
    return { project, ...(backupPath ? { backupPath } : {}) };
  }

  private async persistProject(project: ProjectManifest, explicitPath = this.activeProjectPath): Promise<void> {
    // New imports and filesystem aliases may introduce conflicts after the project was opened.
    // Recheck before *every* named project write, including undo/redo.
    if (explicitPath) {
      await this.assertExternalProjectPath(explicitPath);
      await assertOutputPathNotProtected(explicitPath, protectedProjectPaths(project));
    }
    await this.backupBeforeEdit();
    const writes = explicitPath ? [{ filePath: explicitPath, value: project }] : [];
    await this.writeJsonFilesTogether([...writes, { filePath: this.manifestPath, value: project }]);
  }

  private async writeProjectFile(filePath: string, project: ProjectManifest): Promise<void> {
    await this.writeJsonFile(filePath, project);
  }

  /** A prepared journal makes a project switch recoverable after a process kill between writes. */
  private async recoverInterruptedSwitch(): Promise<boolean> {
    const raw = await readTextIfExists(this.switchJournalPath);
    if (raw === undefined) return false;
    const journal: unknown = JSON.parse(raw);
    if (
      !Array.isArray(journal) ||
      journal.length < 2 ||
      journal.length > 3 ||
      !journal.every(
        (entry) =>
          entry &&
          typeof entry.filePath === "string" &&
          path.isAbsolute(entry.filePath) &&
          typeof entry.next === "string" &&
          (entry.previous === null || typeof entry.previous === "string"),
      ) ||
      !journal.some((entry) => entry.filePath === this.manifestPath) ||
      new Set(journal.map((entry) => entry.filePath)).size !== journal.length
    )
      throw new Error("專案切換復原記錄格式不正確，未改動任何專案檔。");
    const sessionEntry = journal.find((entry) => entry.filePath === this.sessionPath);
    const external = journal.find(
      (entry) => entry.filePath !== this.sessionPath && entry.filePath !== this.manifestPath,
    );
    // Save-as changes the pointer, while ordinary autosave mirrors the currently
    // named project. Both forms need rollback recovery, but never touch an unrelated path.
    const authorizedExternalPath = external
      ? sessionEntry
        ? JSON.parse(sessionEntry.next)?.filePath
        : JSON.parse((await readTextIfExists(this.sessionPath)) ?? "{}")?.filePath
      : undefined;
    if (
      (!sessionEntry && (!external || journal.length !== 2)) ||
      (external &&
        (typeof authorizedExternalPath !== "string" ||
          !sameProjectFilePath(authorizedExternalPath, external.filePath) ||
          ![".swproj", ".json"].includes(path.extname(external.filePath).toLowerCase())))
    )
      throw new Error("專案切換復原記錄包含未預期的檔案，未改動任何專案檔。");
    // Refuse to overwrite a file changed independently since the interrupted transaction.
    const recoverable: typeof journal = [];
    for (const entry of journal) {
      const current = (await readTextIfExists(entry.filePath)) ?? null;
      if (current === entry.previous || current === entry.next) recoverable.push(entry);
      // The user's own file: its drive is unplugged, or it was edited elsewhere. Leave it alone and roll back only
      // the internal copies; initialize() then compares both sides. Throwing here left the app without a window.
      else if (entry !== external) throw new Error(`專案切換復原時發現外部修改，已保留檔案：${entry.filePath}`);
    }
    for (const entry of recoverable.reverse()) {
      const current = (await readTextIfExists(entry.filePath)) ?? null;
      if (current === entry.previous) continue;
      if (entry.previous === null) await rm(entry.filePath, { force: true });
      else await this.writeTextFile(entry.filePath, entry.previous);
    }
    await rm(this.switchJournalPath, { force: true });
    return true;
  }

  /**
   * Writes several JSON files as one unit. A durable intent for project switches
   * and named-project autosaves is written before touching any target; removal is
   * the commit point.
   */
  private async writeJsonFilesTogether(writes: { filePath: string; value: unknown }[]): Promise<void> {
    if (this.switchRecoveryPending) throw new Error("上次專案切換尚未復原，請重新啟動應用程式。");
    if (
      writes.some((entry, index) =>
        writes.slice(0, index).some((other) => sameProjectFilePath(entry.filePath, other.filePath)),
      )
    )
      throw new Error("專案交易包含重複寫入路徑，已保護原始檔案。");
    const journaled = writes.length > 1;
    const previous: { filePath: string; previous: string | null; next: string }[] = [];
    for (const { filePath, value } of writes)
      previous.push({
        filePath,
        previous: (await readTextIfExists(filePath)) ?? null,
        next: `${JSON.stringify(value, null, 2)}\n`,
      });
    if (journaled) {
      if ((await readTextIfExists(this.switchJournalPath)) !== undefined)
        throw new Error("上次專案切換尚未復原，請重新啟動應用程式。");
      await this.writeJsonFile(this.switchJournalPath, previous);
      this.switchRecoveryPending = true;
    }
    let attempted = 0;
    try {
      for (const { filePath, value } of writes) {
        attempted += 1;
        await this.writeJsonFile(filePath, value);
      }
      if (journaled) {
        await rm(this.switchJournalPath, { force: true });
        this.switchRecoveryPending = false;
      }
    } catch (error) {
      let restored = true;
      for (const entry of previous.slice(0, attempted).reverse()) {
        try {
          const current = (await readTextIfExists(entry.filePath)) ?? null;
          if (current === entry.previous) continue;
          if (current !== entry.next) {
            restored = false;
            continue;
          }
          if (entry.previous === null) await rm(entry.filePath, { force: true });
          else await this.writeTextFile(entry.filePath, entry.previous);
        } catch {
          restored = false;
        }
      }
      if (journaled && restored) {
        try {
          await rm(this.switchJournalPath, { force: true });
          this.switchRecoveryPending = false;
        } catch {
          /* Keep the recovery pending; do not write more project data. */
        }
      }
      throw error;
    }
  }

  private async writeJsonFile(filePath: string, value: unknown): Promise<void> {
    await this.writeTextFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
  }

  private async writeTextFile(filePath: string, text: string): Promise<void> {
    await mkdir(path.dirname(filePath), { recursive: true });
    const partialPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomUUID()}.partial`);
    try {
      await writeFile(partialPath, text, { encoding: "utf8", flag: "wx", flush: true });
      await finalizePartialOutput(partialPath, filePath);
    } catch (error) {
      await rm(partialPath, { force: true });
      throw error;
    }
  }
}
