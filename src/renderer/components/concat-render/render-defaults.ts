import type {
  AudioProcessingOptions,
  AudioProtectionOptions,
  BgmScopeSelection,
  MainStartCardOptions,
  PostSuccessPowerPreference,
  PreviewResolution,
  RenderTempLocationConfig,
  RenderVideoCodec,
  SourceAsset,
  SubtitleBurnInOptions,
  TransitionDurationSec,
  UserPreferences,
  YoutubeHandoffMode,
} from "../../../shared/domain";
import {
  DEFAULT_AUDIO_PROCESSING_OPTIONS,
  DEFAULT_AUDIO_PROTECTION_OPTIONS,
  DEFAULT_MAIN_START_CARD_OPTIONS,
} from "../../../shared/domain";

export interface RenderDefaultsContext {
  isClip: boolean;
  isIntro: boolean;
  isMain: boolean;
  isYoutubeEligible: boolean;
  initialResolution: PreviewResolution | undefined;
  hasIntroClips: boolean;
  projectName: string | undefined;
  assets: readonly SourceAsset[];
}

export interface ResolvedRenderDefaults {
  transitionSeconds: TransitionDurationSec;
  resolution: PreviewResolution;
  videoCodec: RenderVideoCodec;
  lowMemorySegmented: boolean;
  highSpeedMode: boolean;
  maximumRenderRamGiB: number;
  maximumRenderTempGiB: number | "AUTO";
  tempLocations: RenderTempLocationConfig[];
  tempLocationSelection: "AUTO" | "PRIMARY" | "FALLBACK";
  includeWatermark: boolean;
  postSuccessPower: PostSuccessPowerPreference;
  audioProtection: AudioProtectionOptions;
  audioProcessing: AudioProcessingOptions;
  bgmScopes: BgmScopeSelection;
  youtubeHandoffMode: YoutubeHandoffMode;
  /** Present only when the purpose can be uploaded to YouTube (CONCAT / INTRO). */
  subtitleBurnIn?: SubtitleBurnInOptions;
  /** Present only for INTRO / CONCAT; CLIP leaves the current value untouched. */
  includeBgm?: boolean;
  /** Present only for the main (CONCAT) purpose. */
  main?: {
    prependIntro: boolean;
    mainStartCard: MainStartCardOptions;
    autoUploadEnabled: boolean;
    youtubeFullAutoUploadEnabled: boolean;
    autoUploadStatus: "DISABLED" | "ARMED";
  };
}

export function defaultMainStartCard(projectName: string | undefined): MainStartCardOptions {
  return {
    ...DEFAULT_MAIN_START_CARD_OPTIONS,
    line1: projectName?.trim() || DEFAULT_MAIN_START_CARD_OPTIONS.line1,
  };
}

/** Maps the saved user preferences onto the modal's initial settings for the given purpose. */
export function resolveRenderDefaults(
  preferences: UserPreferences,
  context: RenderDefaultsContext,
): ResolvedRenderDefaults {
  const defaults = preferences.renderDefaults;
  const { isClip, isIntro, isMain, isYoutubeEligible, initialResolution, hasIntroClips, projectName, assets } = context;
  const rememberedAudio = {
    ...DEFAULT_AUDIO_PROCESSING_OPTIONS,
    ...(defaults.audioProcessing ?? {}),
  };
  const canPreserveMultichannel = Boolean(
    isClip &&
    assets.length === 1 &&
    (assets[0].mediaInfo?.audioChannels ?? 0) > 2 &&
    assets[0].mediaInfo?.audioChannelLayout,
  );
  const fullAuto = defaults.youtubeFullAutoUpload !== false;
  const resolved: ResolvedRenderDefaults = {
    transitionSeconds: defaults.transitionSeconds,
    resolution: isClip ? "4K" : (initialResolution ?? defaults.resolution),
    // Older renderer harnesses may omit this field. H.264 hardware output
    // is the safe speed/compatibility default; the probe decides NVENC vs QSV.
    videoCodec: defaults.videoCodec ?? "H264_QSV",
    lowMemorySegmented: defaults.lowMemorySegmented !== false,
    highSpeedMode: defaults.highSpeedMode === true,
    maximumRenderRamGiB: defaults.maximumRenderRamGiB ?? 8,
    maximumRenderTempGiB: defaults.maximumRenderTempGiB ?? 100,
    tempLocations: defaults.tempLocations ?? [],
    tempLocationSelection: defaults.tempLocationSelection ?? "AUTO",
    includeWatermark: defaults.includeWatermark !== false,
    postSuccessPower: defaults.postSuccessPower ?? {
      enabled: false,
      trigger: "RENDER_SUCCESS",
      action: "SHUTDOWN",
    },
    audioProtection: {
      ...DEFAULT_AUDIO_PROTECTION_OPTIONS,
      ...(defaults.audioProtection ?? {}),
    },
    audioProcessing:
      rememberedAudio.mode === "PRESERVE_MULTICHANNEL" && !canPreserveMultichannel
        ? { ...rememberedAudio, mode: "ORIGINAL_STEREO" }
        : rememberedAudio,
    bgmScopes: { intro: true, main: true, ...(defaults.mainBgmScopes ?? {}) },
    // Full auto-upload (main purpose only) forces the official API hand-off.
    youtubeHandoffMode: isMain && fullAuto ? "OFFICIAL_API" : (defaults.youtubeHandoffMode ?? "CHROME_DRAG_DROP"),
  };
  if (isYoutubeEligible)
    resolved.subtitleBurnIn = {
      ...preferences.subtitleBurnInDefaults,
      styleProfile: preferences.subtitlePreviewStyle,
    };
  if (isIntro) resolved.includeBgm = defaults.introPreviewIncludeBgm;
  if (isMain) resolved.includeBgm = defaults.mainPreviewIncludeBgm;
  if (isMain) {
    resolved.main = {
      prependIntro: Boolean(hasIntroClips && defaults.prependIntro),
      mainStartCard: defaults.mainStartCard ?? defaultMainStartCard(projectName),
      autoUploadEnabled: defaults.autoUpload,
      youtubeFullAutoUploadEnabled: fullAuto,
      autoUploadStatus: defaults.autoUpload ? "ARMED" : "DISABLED",
    };
  }
  return resolved;
}
