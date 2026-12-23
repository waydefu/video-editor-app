/**
 * Turns the project plus the chosen output settings into a render request. Used by the output window and by the
 * command layer, so a render started by an agent or a phone is the same render the window would start.
 */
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
  ProjectManifest,
  RenderClipSelection,
  RenderVideoCodec,
  RenderTempLocationConfig,
  SourceAsset,
  SubtitleBurnInOptions,
  TransitionDurationSec,
} from "./domain";
import { isTooShortForTransition, missingDurationMessage, tooShortClipMessage } from "./timeline-plan";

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

function introClipToRenderItem(clip: IntroSuggestion, keyPrefix: string): RenderItem {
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

/** The reason this output cannot start, checked before the user presses 開始輸出. */
export function outputBlocker(input: {
  project: ProjectManifest | undefined;
  isMain: boolean;
  renderItems: readonly RenderItem[];
  transitionSeconds: number;
  generatesStartCard: boolean;
}): string | undefined {
  const { project, isMain, renderItems, transitionSeconds, generatesStartCard } = input;
  const missing = isMain && project ? missingDurationMessage(project) : undefined;
  if (missing) return missing;
  if (renderItems.length + (generatesStartCard ? 1 : 0) < 2) return undefined;
  const transitionMs = transitionSeconds * 1000;
  const index = renderItems.findIndex((item) => isTooShortForTransition(item.outMs - item.inMs, transitionMs));
  if (index < 0) return undefined;
  const item = renderItems[index];
  return tooShortClipMessage(index + 1, item.fileName, item.outMs - item.inMs, transitionMs);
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

/** The name a new output gets unless the user picks another one. */
export function suggestedFileName(purpose: PreviewRenderPurpose, now = new Date()): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}_${two(now.getHours())}${two(now.getMinutes())}`;
  return `SceneryWalker_${purpose === "INTRO" ? "intro" : purpose === "CLIP" ? "4K_clip" : "preview"}_${stamp}.mp4`;
}
