import type {
  AudioProcessingOptions,
  AudioProtectionOptions,
  BgmScopeSelection,
  ConcatRenderEstimate,
  ConcatRenderEstimateRequest,
  ConcatRenderRequest,
  IntroSuggestion,
  MainStartCardOptions,
  PreviewRenderPurpose,
  PreviewResolution,
  RenderClipSelection,
  RenderVideoCodec,
  RenderTempLocationConfig,
  SourceAsset,
  SubtitleBurnInOptions,
  TransitionDurationSec,
} from "../../../shared/domain";

export type RenderResourceProfile = "LOW_DISK" | "BALANCED" | "HIGH_SPEED";

/** One visual input of the render, in output order. */
export interface RenderItem {
  key: string;
  assetId: string;
  fileName: string;
  inMs: number;
  outMs: number;
  mediaInsertionId: string | undefined;
  section: "INTRO" | "MAIN";
}

export function resourceProfileFor(lowMemorySegmented: boolean, highSpeedMode: boolean): RenderResourceProfile {
  return lowMemorySegmented ? "LOW_DISK" : highSpeedMode ? "HIGH_SPEED" : "BALANCED";
}

export function introClipToRenderItem(clip: IntroSuggestion, keyPrefix: string): RenderItem {
  return {
    key: `${keyPrefix}${clip.id}`,
    assetId: clip.assetId,
    fileName: clip.fileName,
    inMs: clip.inMs,
    outMs: clip.outMs,
    mediaInsertionId: undefined,
    section: "INTRO",
  };
}

export function buildRenderItems(input: {
  assets: readonly SourceAsset[];
  effectiveIntroClips: readonly IntroSuggestion[];
  isIntro: boolean;
  isMain: boolean;
  mainClips: readonly RenderClipSelection[] | undefined;
  prependIntro: boolean;
}): RenderItem[] {
  const { assets, effectiveIntroClips, isIntro, isMain, mainClips, prependIntro } = input;
  if (isIntro) return effectiveIntroClips.map((clip) => introClipToRenderItem(clip, ""));
  return [
    ...(isMain && prependIntro ? effectiveIntroClips.map((clip) => introClipToRenderItem(clip, "intro:")) : []),
    ...(mainClips ?? []).map((clip, index): RenderItem => ({
      key: `${clip.assetId}:${clip.inMs}:${clip.outMs}:${clip.mediaInsertionId ?? "main"}:${index}`,
      assetId: clip.assetId,
      fileName: assets.find((asset) => asset.id === clip.assetId)?.fileName ?? clip.assetId,
      inMs: clip.inMs,
      outMs: clip.outMs,
      mediaInsertionId: clip.mediaInsertionId,
      section: "MAIN",
    })),
  ];
}

export function toClipSelections(items: readonly RenderItem[]): RenderClipSelection[] {
  return items.map((item) => ({
    assetId: item.assetId,
    inMs: item.inMs,
    outMs: item.outMs,
    ...(item.mediaInsertionId ? { mediaInsertionId: item.mediaInsertionId } : {}),
  }));
}

/** Duration of the visual items minus transition overlaps; undefined when any item has no positive length. */
export function estimateItemsDurationMs(items: readonly RenderItem[], transitionSeconds: number): number | undefined {
  if (items.some((item) => item.outMs <= item.inMs)) return undefined;
  return Math.max(
    0,
    items.reduce((sum, item) => sum + item.outMs - item.inMs, 0) -
      transitionSeconds * 1000 * Math.max(0, items.length - 1),
  );
}

/** Adds the generated main-start card (and its transition effect) when an intro is prepended to the main render. */
export function estimateTotalDurationMs(input: {
  itemsDurationMs: number | undefined;
  isMain: boolean;
  prependIntro: boolean;
  mainStartCard: Pick<MainStartCardOptions, "durationSeconds" | "transitionStyle">;
  transitionSeconds: number;
}): number | undefined {
  const { itemsDurationMs, isMain, prependIntro, mainStartCard, transitionSeconds } = input;
  if (itemsDurationMs === undefined) return undefined;
  return Math.max(
    0,
    itemsDurationMs +
      (isMain && prependIntro
        ? mainStartCard.durationSeconds * 1000 +
          (mainStartCard.transitionStyle === "HARD_CUT" ? transitionSeconds * 1000 : -transitionSeconds * 1000)
        : 0),
  );
}

export function buildEstimateRequest(input: {
  outputToken: string;
  expectedDurationMs: number;
  resolution: PreviewResolution;
  videoCodec: RenderVideoCodec;
  lowMemorySegmented: boolean;
  highSpeedMode: boolean;
  resourceProfile: RenderResourceProfile;
  maximumRenderRamGiB: number;
  maximumRenderTempGiB: number | "AUTO";
  tempLocations: RenderTempLocationConfig[];
  tempLocationSelection: "AUTO" | "PRIMARY" | "FALLBACK";
  renderItems: readonly RenderItem[];
  transitionSeconds: TransitionDurationSec;
  generatesStartCard: boolean;
}): ConcatRenderEstimateRequest {
  return {
    outputToken: input.outputToken,
    expectedDurationMs: input.expectedDurationMs,
    resolution: input.resolution,
    videoCodec: input.videoCodec,
    lowMemorySegmented: input.lowMemorySegmented,
    highSpeedMode: input.highSpeedMode,
    resourceProfile: input.resourceProfile,
    maximumRenderRamGiB: input.maximumRenderRamGiB,
    maximumRenderTempGiB: input.maximumRenderTempGiB,
    ...(input.tempLocations.length
      ? { tempLocations: input.tempLocations, tempLocationSelection: input.tempLocationSelection }
      : {}),
    orderedAssetIds: input.renderItems.map((item) => item.assetId),
    clipSelections: toClipSelections(input.renderItems),
    transitionSeconds: input.transitionSeconds,
    generatedInputCount: input.generatesStartCard ? 1 : 0,
  };
}

/** The estimate for the mode the user will actually run, falling back to the legacy mode keys. */
export function selectedModeEstimate(estimate: ConcatRenderEstimate, resourceProfile: RenderResourceProfile) {
  return resourceProfile === "LOW_DISK"
    ? (estimate.modeEstimates.lowDisk ?? estimate.modeEstimates.lowMemory)
    : resourceProfile === "HIGH_SPEED"
      ? (estimate.modeEstimates.highSpeed ?? estimate.modeEstimates.normal)
      : (estimate.modeEstimates.balanced ?? estimate.modeEstimates.normal);
}

/** Warnings used by the remote-start preflight (no legacy fallback, matching the original behavior). */
export function remoteModeWarnings(
  estimate: ConcatRenderEstimate | undefined,
  resourceProfile: RenderResourceProfile,
): string[] | undefined {
  return resourceProfile === "LOW_DISK"
    ? estimate?.modeEstimates.lowDisk?.warnings
    : resourceProfile === "HIGH_SPEED"
      ? estimate?.modeEstimates.highSpeed?.warnings
      : estimate?.modeEstimates.balanced?.warnings;
}

export function resourceWarningPrompt(warnings: readonly string[]): string {
  return [
    "目前系統資源有以下提醒：",
    "",
    ...warnings.map((warning) => `• ${warning}`),
    "",
    "按『確定』仍繼續；按『取消』先返回並關閉其他大型程式。",
  ].join("\n");
}

export function remoteWarningPrompt(warnings: readonly string[]): string {
  return [
    "遠端開始仍會執行最新系統預檢。當前有以下提醒：",
    ...warnings.map((item) => `• ${item}`),
    "",
    "仍要準備給 iPhone 啟動嗎？",
  ].join("\n");
}

/** Maps a render rejection to the user-facing message; cancellation gets a friendly note. */
export function renderFailureMessage(reason: unknown): { message: string; cancelled: boolean } {
  const message = reason instanceof Error ? reason.message : String(reason);
  const cancelled = message.includes("取消");
  return { message: cancelled ? "已取消產出；未留下不完整的輸出檔。" : message, cancelled };
}

export function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export interface RenderRequestSettings {
  outputToken: string | undefined;
  renderItems: readonly RenderItem[];
  transitionSeconds: TransitionDurationSec;
  resolution: PreviewResolution;
  videoCodec: RenderVideoCodec;
  includeWatermark: boolean;
  audioProtection: AudioProtectionOptions;
  audioProcessing: AudioProcessingOptions;
  purpose: PreviewRenderPurpose;
  isMain: boolean;
  isClip: boolean;
  isYoutubeEligible: boolean;
  prependIntro: boolean;
  subtitleBurnIn: SubtitleBurnInOptions;
  includeBgm: boolean;
  bgmScopes: BgmScopeSelection;
  totalEstimatedDurationMs: number | undefined;
  lowMemorySegmented: boolean;
  highSpeedMode: boolean;
  resourceProfile: RenderResourceProfile;
  maximumRenderRamGiB: number;
  maximumRenderTempGiB: number | "AUTO";
  tempLocations: RenderTempLocationConfig[];
  tempLocationSelection: "AUTO" | "PRIMARY" | "FALLBACK";
  mainStartCard: MainStartCardOptions;
}

/** The request sent to startConcatRender / prepareRemoteRender for the current modal settings. */
export function buildRenderRequest(
  settings: RenderRequestSettings,
  resourceWarningAcknowledged = false,
): ConcatRenderRequest {
  const { isMain, isClip, isYoutubeEligible, prependIntro, bgmScopes, tempLocations } = settings;
  return {
    outputToken: settings.outputToken ?? "",
    orderedAssetIds: settings.renderItems.map((item) => item.assetId),
    clipSelections: toClipSelections(settings.renderItems),
    transitionSeconds: settings.transitionSeconds,
    resolution: settings.resolution,
    videoCodec: settings.videoCodec,
    includeWatermark: settings.includeWatermark,
    audioProtection: settings.audioProtection,
    audioProcessing: settings.audioProcessing,
    purpose: settings.purpose,
    prependIntro: isMain && prependIntro,
    subtitleBurnIn: isYoutubeEligible ? settings.subtitleBurnIn : { enabled: false, tracks: [] },
    includeBgm: isClip ? false : settings.includeBgm,
    ...(isMain ? { bgmScopes: { intro: prependIntro && bgmScopes.intro, main: bgmScopes.main } } : {}),
    estimatedDurationMs: settings.totalEstimatedDurationMs,
    lowMemorySegmented: settings.lowMemorySegmented,
    highSpeedMode: settings.highSpeedMode,
    resourceProfile: settings.resourceProfile,
    maximumRenderRamGiB: settings.maximumRenderRamGiB,
    maximumRenderTempGiB: settings.maximumRenderTempGiB,
    ...(tempLocations.length ? { tempLocations, tempLocationSelection: settings.tempLocationSelection } : {}),
    resourceWarningAcknowledged,
    ...(isMain && prependIntro ? { mainStartCard: settings.mainStartCard } : {}),
  };
}
