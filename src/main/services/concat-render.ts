import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isTooShortForTransition, missingDurationMessage, tooShortClipMessage } from "../../shared/timeline-plan";
import type {
  AudioProtectionOptions,
  BgmScopeSelection,
  ConcatRenderProgress,
  ConcatRenderRequest,
  ConcatRenderResult,
  PreviewResolution,
  ShortsFraming,
  SourceAsset,
  TransitionDurationSec,
  VolumeSegment,
  BgmTrack,
  SubtitleRenderLanguage,
  SubtitleTranslationProvider,
  ZoomSegment,
  ZoomEnhancementPreset,
  MainStartCardOptions,
  WatermarkSettings,
  RenderVideoCodec,
  RenderRuntimePolicy,
  InsertionAudioPlan,
  IntroSuggestion,
  RenderClipSelection,
  InsertionSfxEvent,
  ProjectManifest,
  ResumeCompatibilityReport,
  ResumeStorageAnalysis,
  ResumeStorageExecutionResult,
  RenderTempLocationConfig,
  TemporaryArtifactInventory,
  TemporaryArtifactInventoryItem,
  RenderDiskRuntimeSnapshot,
  SystemResourceSnapshot,
} from "../../shared/domain";
import {
  AUDIO_PROTECTION_RANGES,
  DEFAULT_AUDIO_PROTECTION_OPTIONS,
  DEFAULT_MAIN_START_CARD_OPTIONS,
  DEFAULT_ZOOM_ENHANCEMENT_PRESET,
  usesAiVoice,
} from "../../shared/domain";
import { colorPreset } from "../../shared/color-presets";
import {
  DEFAULT_INTRO_TARGET_DURATION_MS,
  DEFAULT_SOURCE_AUDIO_VOLUME_PERCENT,
  INTRO_MAX_SEGMENTS,
  INTRO_EDIT_MIN_SEGMENT_MS,
  MAX_IMAGE_DURATION_MS,
  MIN_IMAGE_DURATION_MS,
} from "../../shared/domain";
import { assertSafeHexId } from "./path-safety";
import { ProjectStore } from "./project-store";
import { SourceService } from "./source-service";
import { MediaProbe } from "./media-probe";
import { finalizePartialOutput } from "./atomic-output";
import { fileVersion, sameFileVersion, type FileVersion } from "./file-version";
import { assertOutputPathNotProtected, protectedProjectPaths } from "./protected-output-path";
import { imageDurationMs, mainRenderSelections } from "../../shared/editing-rules";
import { selectBgmTracksForScopes } from "../../shared/bgm-placement";
import { introSegmentsForOutput } from "../../shared/intro-duration";
import {
  buildSubtitleAss,
  escapeFfmpegFilterPath,
  validateSubtitleBurnInOptions,
  writeSubtitleAss,
} from "./subtitle-burn-in";
import type { SubtitleTranslationService } from "./subtitle-translation";
import { normalizeWatermarkSettings, watermarkAppliesToPurpose, watermarkRenderedText } from "../../shared/watermark";
import { sanitizeAudioProtectionOptions, sanitizeBgmScopeSelection } from "./user-preferences";
import { readColorSpace } from "./source-color";
import { needsPictureRead, pictureReadArguments, soundAt, soundOnClipTime } from "./source-sound";
import { AI_VOICE_VERSION, type VoiceSeparation } from "./voice-separation";
import { ClipSilenceDetector, type SilenceDetector } from "./silence-detection";
import { usesBlurredCanvas } from "../../shared/output-canvas";
import { uncoveredIntervals } from "../../shared/audio-coverage";
import {
  OUTPUT_FRAME_SECONDS,
  planRenderSegments,
  type RenderSegment,
  type SegmentedRenderPlan,
} from "../../shared/segmented-render-plan";
import { RenderCheckpointStore, type RenderCheckpointRecord, type RenderCheckpointSegment } from "./render-checkpoint";
import { registerChild } from "./child-registry";
import { StageProgressTracker } from "./stage-progress";
import { captureSystemResources } from "./system-resource";
import { decideAdaptiveConcurrency, type AdaptiveConcurrencyState } from "./adaptive-render";
import type { RenderCommandState } from "./render-command-state";
import { OUTPUT_RESOLUTIONS, outputDimensions } from "../../shared/render-profile";
import type { RenderHardwareService } from "./render-hardware";
import { RenderElapsedTracker } from "./render-elapsed";
import { sanitizeAudioProcessingOptions } from "./audio-processing";
import { ORIENTATION_NORMALIZER_VERSION, orientationNormalizationFilter } from "../../shared/media-orientation";
import {
  buildInsertionAudioPlan,
  resolveShortsIntroSelections,
  resolveShortsMainSelections,
} from "../../shared/insertion-audio-plan";
import { validateShortsBgm } from "../../shared/shorts-bgm";
import { normalizeShortsFraming } from "../../shared/shorts-framing";
import {
  MAIN_START_CHINESE_FONTS,
  MAIN_START_ENGLISH_FONTS,
  MAIN_START_EXTRA_LINE_SIZE,
  MAIN_START_LINE_COUNT,
  MAIN_START_LINE_MAX_CHARS,
} from "../../shared/main-start-card";
import { buildStartCardAss, writeStartCardAss } from "./start-card";
import { buildInsertionAudioPostArguments } from "./insertion-audio-render";
import { DECODED_COPY_VERSION } from "./photo-decoder";
import { photoSoundKey, type PhotoSoundFile, type PhotoSoundSource } from "./photo-sound";
import {
  DiskSpacePauseError,
  RenderDiskMonitor,
  estimateResumeAdditionalPeak,
  isEnospcError,
  remainingAdditionalWriteBytes,
  hardSafetyLimitBytes,
  volumeRoot,
} from "./render-disk-space";
import { probeRenderTempLocations, selectRenderTempForNextJob } from "./render-temp-scheduler";
import { artifactDestination, buildResumeStoragePlan } from "./render-storage-recovery";
import { scanRegisteredTemporaryArtifacts } from "./temporary-artifact-inventory";
import {
  estimatedIntermediateBytes,
  intermediateBitrateArgs,
  resourceProfileFromLegacy,
  type RenderResourceProfile,
} from "../../shared/render-resource";

export interface ConcatInput {
  sourcePath: string;
  sourceVideoCodec?: string;
  /** Path-independent source identity for new checkpoint keys. */
  sourceRenderIdentity?: {
    sizeBytes: number;
    modifiedAt: string;
    durationMs?: number;
    videoCodec?: string;
    width?: number;
    height?: number;
    frameRate?: string;
    rotationDegrees?: number;
    audioCodec?: string;
    audioSampleRate?: number;
    audioChannels?: number;
    audioChannelLayout?: string;
  };
  /** Local filesystem continuity evidence; deliberately excluded from path-independent keys. */
  observedSourceVersion?: FileVersion;
  assetId?: string;
  startMs?: number;
  durationMs: number;
  hasAudio: boolean;
  detectedSilent?: boolean;
  isImage?: boolean;
  isPortrait?: boolean;
  /** Set when FFmpeg reads a decoded copy of the photo. */
  photoCopyVersion?: string;
  /** ffprobe Display Matrix rotation normalized to 0/90/180/270. */
  orientationRotationDegrees?: number;
  photoSoundEnabled?: boolean;
  photoSoundInputIndex?: number;
  /** The clip's sound with its voices already lowered; read instead of the source's own sound. */
  reducedVoicePath?: string;
  volumeSegments?: VolumeSegment[];
  colorFilters?: string[];
  zoomSegments?: ZoomSegment[];
  /** The colour space the video names. Set after the checkpoint keys, which do not contain it. */
  colorSpace?: string;
  /** Set only for Shorts that cut a 9:16 frame out of the picture. */
  shortsFraming?: ShortsFraming;
  mainStartCard?: MainStartCardOptions & {
    sourceDurationMs: number;
    /** Subtitle file with the card's text, and its content. */
    assFilePath: string;
    assText: string;
  };
  /** Stable identity used only for persistent intermediate checkpoint reuse. */
  checkpointKey?: string;
  insertionAudioInstanceId?: string;
  insertionAudioScope?: "INTRO" | "MAIN";
}

export function pictureBaseStageRequired(persistentBase: { outputPath: string } | undefined): boolean {
  return !persistentBase;
}
export interface BgmRenderInput extends BgmTrack {
  loop?: boolean;
  sourceSpanMs?: number;
  insertionRangeId?: string;
  loopCrossfadeMs?: number;
  loopStrategy?: "NONE" | "CROSSFADE" | "BOUNDED_DECLICK_FALLBACK";
}

export interface ConcatFilterPlan {
  filterGraph: string;
  videoOutputLabel: string;
  audioOutputLabel: string;
  expectedDurationMs: number;
  width: number;
  height: number;
}

export interface ConcatFilterBuildOptions {
  /** Input video/audio already has geometry, color, gain and privacy processing baked in. */
  inputsAreNormalized?: boolean;
  /** Intermediate stages defer the master limiter until BGM and overlays are applied. */
  skipFinalDynamics?: boolean;
  /** QSV frames must be downloaded before the established CPU filter chain. */
  hardwareDecodedInputIndexes?: ReadonlySet<number>;
  /** Canonical independent SFX events; indexes follow visual, legacy shutter and BGM inputs. */
  timedSfxInputs?: InsertionSfxEvent[];
  /** Build only the picture or only the sound chain; the other output label is "". */
  streams?: "VIDEO" | "AUDIO";
  /** The first input starts this much after its timeline position; transitions move earlier by the same amount. */
  firstInputLagSeconds?: number;
}

type HardwareDecodeBackend = "D3D11" | "CUDA";

export interface WatermarkRenderResources {
  chineseTextFilePath: string;
  englishTextFilePath: string;
  chineseFontFilePath: string;
  englishFontFilePath: string;
}

const TRANSITIONS = new Set<TransitionDurationSec>([0.3, 0.5, 0.7]);
const RESOLUTION_NAMES = new Set<PreviewResolution>(OUTPUT_RESOLUTIONS);
const MAIN_START_TRANSITIONS = new Set(["DISSOLVE", "FADE_BLACK", "HARD_CUT"] as const);
const LOW_MEMORY_MAX_FILTER_INPUTS = 6;
/** Silent-clip gaps shorter than this are left silent instead of starting the music for a blip. */
const AUTO_DUB_MINIMUM_GAP_MS = 1_000;
/** Checkpoint label for reduction-stage audio; validated against the probed codec on resume. */
const INTERMEDIATE_AUDIO_FORMAT = "FLAC 48 kHz stereo";
/** Single-pass segments aim at about one minute of output each (1800 frames at 29.97 fps). */
const SINGLE_PASS_TARGET_SEGMENT_FRAMES = 1_800;
/** Checkpoint level of single-pass segments, far from the intermediate tree's levels (1, 2, 3...). */
const SINGLE_PASS_SEGMENT_LEVEL = 100;
/** Part of every single-pass segment key: raise it when the rendered picture or sound changes. */
const SINGLE_PASS_PIPELINE_VERSION = 1;
/** Part of every key of a saved file with ducked sound: raise it when the voice ducking filters change. */
const VOICE_DUCKING_VERSION = 2;
/** Part of every key of a saved file with clip sound: raise it when the time of that sound in the clip changes. */
const SOUND_TIMING_VERSION = 1;
/** The band that voice ducking may lower, in Hz. The level of anything outside it never changes. */
const VOICE_BAND_SPLIT_HZ = "180 8000";

export function groupLowMemoryInputs(
  inputs: ConcatInput[],
  maximumInputs = LOW_MEMORY_MAX_FILTER_INPUTS,
): ConcatInput[][] {
  if (!Number.isInteger(maximumInputs) || maximumInputs < 3) throw new Error("低記憶體批次至少需要容納三個片段。");
  const groups: ConcatInput[][] = [];
  let start = 0;
  while (start < inputs.length) {
    let end = Math.min(inputs.length, start + maximumInputs);
    if (end < inputs.length) {
      // Keep a generated Main-start card with both adjacent clips so its
      // custom HARD_CUT/FADE_BLACK semantics are resolved in the leaf stage.
      if (inputs[end]?.mainStartCard && end - start > 2) end -= 1;
      else if (inputs[end - 1]?.mainStartCard) end = Math.min(inputs.length, end + 1);
    }
    groups.push(inputs.slice(start, end));
    start = end;
  }
  return groups;
}

export function validateAudioProtectionOptions(raw?: AudioProtectionOptions): AudioProtectionOptions {
  if (raw === undefined) return { ...DEFAULT_AUDIO_PROTECTION_OPTIONS };
  if (!raw || typeof raw !== "object") throw new Error("人聲與突發聲音保護設定無效。");
  const sanitized = sanitizeAudioProtectionOptions(raw);
  const booleanKeys = [
    "enabled",
    "autoDuckVoiceAndSuddenSounds",
    "preserveDistantCrowdAmbience",
    "preserveSceneMatchedSounds",
    "eqEnabled",
  ] as const;
  if (
    booleanKeys.some((key) => typeof raw[key] !== "boolean" || raw[key] !== sanitized[key]) ||
    raw.maxDuckingDb !== sanitized.maxDuckingDb ||
    raw.eqReductionDb !== sanitized.eqReductionDb ||
    raw.peakCeilingDb !== sanitized.peakCeilingDb
  ) {
    const { maxDuckingDb, eqReductionDb } = AUDIO_PROTECTION_RANGES;
    throw new Error(
      `人聲保護範圍無效：最大壓低須為 ${maxDuckingDb.min}–${maxDuckingDb.max} dB、EQ 須為 ${eqReductionDb.min}–${eqReductionDb.max} dB，每 0.5 dB 一級；峰值上限須為 -1 或 -2 dB。`,
    );
  }
  return sanitized;
}

/** Key fields for saved files that hold clip sound; the ducking fields only when the ducking filters are used. */
function soundKey(audioProtection: AudioProtectionOptions): {
  soundTimingVersion: number;
  voiceDuckingVersion?: number;
  voiceDucking?: AudioProtectionOptions;
  aiVoiceVersion?: number;
} {
  return {
    soundTimingVersion: SOUND_TIMING_VERSION,
    ...(audioProtection.enabled && audioProtection.autoDuckVoiceAndSuddenSounds
      ? {
          voiceDuckingVersion: VOICE_DUCKING_VERSION,
          voiceDucking: audioProtection,
          ...(audioProtection.aiVoiceSeparation ? { aiVoiceVersion: AI_VOICE_VERSION } : {}),
        }
      : {}),
  };
}

/** Staged files hold picture and sound together, so one with older sound has to be made again. */
function hasOutdatedSound(segment: RenderCheckpointSegment, audioProtection: AudioProtectionOptions): boolean {
  const { voiceDuckingVersion } = soundKey(audioProtection);
  return (
    segment.level !== SINGLE_PASS_SEGMENT_LEVEL &&
    (segment.soundTimingVersion !== SOUND_TIMING_VERSION ||
      (voiceDuckingVersion !== undefined && segment.voiceDuckingVersion !== voiceDuckingVersion))
  );
}

/** Files with lowered voices come after every other input, in clip order. */
function reducedVoiceArguments(inputs: ConcatInput[]): string[] {
  return inputs.flatMap((input) => (input.reducedVoicePath ? ["-i", input.reducedVoicePath] : []));
}

/**
 * The saved master holds picture and clip sound. `pictureBaseRenderSignature` stays as it is, so a job from an older
 * version keeps its finished picture segments, but a master with sound from an older version is not found.
 */
export function baseMasterKey(pictureBaseSignature: string, audioProtection: AudioProtectionOptions): string {
  return createHash("sha256")
    .update(canonicalSerialize({ pictureBaseSignature, ...soundKey(audioProtection) }))
    .digest("hex")
    .toUpperCase();
}

export function validateBgmScopeSelection(raw?: BgmScopeSelection): BgmScopeSelection {
  if (raw === undefined) return sanitizeBgmScopeSelection(undefined);
  if (!raw || typeof raw !== "object" || typeof raw.intro !== "boolean" || typeof raw.main !== "boolean") {
    throw new Error("配樂範圍無效；片頭與正片選項必須明確指定。");
  }
  return { intro: raw.intro, main: raw.main };
}

export function concatInputStartTimesMs(inputs: ConcatInput[], transitionSeconds: TransitionDurationSec): number[] {
  if (!inputs.length) return [];
  const starts = [0];
  let accumulatedMs = inputs[0].durationMs;
  for (let index = 1; index < inputs.length; index += 1) {
    const cardTransition =
      inputs[index].mainStartCard?.transitionStyle ?? inputs[index - 1].mainStartCard?.transitionStyle;
    const overlapMs = cardTransition === "HARD_CUT" ? 0 : transitionSeconds * 1000;
    starts.push(Math.max(0, accumulatedMs - overlapMs));
    accumulatedMs += inputs[index].durationMs - overlapMs;
  }
  return starts;
}

export function validateMainStartCardOptions(raw: MainStartCardOptions): MainStartCardOptions {
  if (!raw || typeof raw !== "object") throw new Error("請先完成正片開始提示頁設定。");
  const integerInRange = (value: unknown, minimum: number, maximum: number) =>
    Number.isInteger(value) && Number(value) >= minimum && Number(value) <= maximum;
  if (!integerInRange(raw.durationSeconds, 3, 7)) throw new Error("正片開始提示頁須為 3–7 秒。");
  if (typeof raw.line1 !== "string" || !raw.line1.trim() || raw.line1.length > 80 || /[\r\n]/.test(raw.line1))
    throw new Error("提示頁第一行文字須為 1–80 個字且不可換行。");
  if (typeof raw.line2 !== "string" || !raw.line2.trim() || raw.line2.length > 80 || /[\r\n]/.test(raw.line2))
    throw new Error("提示頁第二行文字須為 1–80 個字且不可換行。");
  if (!integerInRange(raw.line1FontSize1080p, 36, 180) || !integerInRange(raw.line2FontSize1080p, 30, 160))
    throw new Error("提示頁文字大小設定無效。");
  if (!integerInRange(raw.lineGap1080p, 50, 240)) throw new Error("提示頁行距設定無效。");
  for (const text of [raw.line3, raw.line4])
    if (
      text !== undefined &&
      (typeof text !== "string" || text.length > MAIN_START_LINE_MAX_CHARS || /[\r\n]/.test(text))
    )
      throw new Error("提示頁第三、四行文字最多 80 個字且不可換行。");
  for (const size of [raw.line3FontSize1080p, raw.line4FontSize1080p])
    if (
      size !== undefined &&
      !integerInRange(size, MAIN_START_EXTRA_LINE_SIZE.minimum, MAIN_START_EXTRA_LINE_SIZE.maximum)
    )
      throw new Error("提示頁文字大小設定無效。");
  if (
    raw.lineFonts !== undefined &&
    (!Array.isArray(raw.lineFonts) ||
      raw.lineFonts.length > MAIN_START_LINE_COUNT ||
      raw.lineFonts.some(
        (fonts) =>
          (fonts?.chinese !== undefined && !MAIN_START_CHINESE_FONTS.includes(fonts.chinese)) ||
          (fonts?.english !== undefined && !MAIN_START_ENGLISH_FONTS.includes(fonts.english)),
      ))
  )
    throw new Error("提示頁字型設定無效。");
  if (!integerInRange(raw.overlayOpacityPercent, 30, 85)) throw new Error("半透明遮罩須為 30%–85%。");
  if (!MAIN_START_TRANSITIONS.has(raw.transitionStyle)) throw new Error("正片開始提示頁轉場選項無效。");
  if (
    raw.backgroundIntroSegmentId !== undefined &&
    (typeof raw.backgroundIntroSegmentId !== "string" ||
      !raw.backgroundIntroSegmentId.trim() ||
      raw.backgroundIntroSegmentId.length > 200 ||
      /[\r\n\0]/.test(raw.backgroundIntroSegmentId))
  ) {
    throw new Error("提示頁背景片頭片段識別無效。");
  }
  return {
    ...raw,
    line1: raw.line1.trim(),
    line2: raw.line2.trim(),
    backgroundIntroSegmentId: raw.backgroundIntroSegmentId?.trim() || undefined,
  };
}

function resolveWatermarkFonts(): { chinese: string; english: string } {
  const windowsRoot = process.env.WINDIR || "C:\\Windows";
  const chinese = ["msjhbd.ttc", "msjh.ttc", "msyhbd.ttc", "msyh.ttc", "arial.ttf"]
    .map((name) => path.join(windowsRoot, "Fonts", name))
    .find(existsSync);
  const english = ["arial.ttf", "segoeuib.ttf", "msjhbd.ttc", "msjh.ttc"]
    .map((name) => path.join(windowsRoot, "Fonts", name))
    .find(existsSync);
  if (!chinese || !english) throw new Error("找不到可用的 Windows 浮水印字型，已阻擋輸出。");
  return { chinese, english };
}

function ffmpegNumber(value: number): string {
  return Number(value.toFixed(6)).toString();
}

const MAX_BGM_CROSSFADE_REPEATS = 32;

/**
 * Build a finite, bounded BGM loop. Ordinary ranges use a real acrossfade at
 * every loop seam. Extremely short source spans fall back to aloop plus a
 * short gain envelope, so an accidental tiny range cannot explode the graph.
 */
function buildBgmSourceChain(
  inputIndex: number,
  bgmIndex: number,
  track: BgmRenderInput,
  durationSeconds: number,
  sourceSpanMs: number,
): { filters: string[]; outputLabel: string } {
  const prefix = `bgm${bgmIndex}`;
  const sourceInSeconds = track.sourceInMs / 1000;
  const sourceSpanSeconds = sourceSpanMs / 1000;
  const requestedCrossfadeSeconds = Math.max(0, (track.loopCrossfadeMs ?? 0) / 1000);
  const crossfadeSeconds = Math.min(requestedCrossfadeSeconds, sourceSpanSeconds / 4);
  const repeatPeriodSeconds = Math.max(0.001, sourceSpanSeconds - crossfadeSeconds);
  const repeatCount = track.loop
    ? Math.max(1, Math.ceil(Math.max(0, durationSeconds - crossfadeSeconds) / repeatPeriodSeconds))
    : 1;
  const baseChain = [
    `[${inputIndex}:a:0]atrim=start=${ffmpegNumber(sourceInSeconds)}:end=${ffmpegNumber(sourceInSeconds + sourceSpanSeconds)}`,
    "asetpts=PTS-STARTPTS",
    "aresample=48000",
    "aformat=sample_rates=48000:channel_layouts=stereo",
  ].join(",");
  if (track.loop && repeatCount > 1 && repeatCount <= MAX_BGM_CROSSFADE_REPEATS && crossfadeSeconds > 0) {
    const splitLabels = Array.from({ length: repeatCount }, (_, index) => `${prefix}loop${index}`);
    const filters = [`${baseChain},asplit=${repeatCount}${splitLabels.map((label) => `[${label}]`).join("")}`];
    let outputLabel = splitLabels[0];
    for (let index = 1; index < splitLabels.length; index += 1) {
      const nextLabel = `${prefix}cross${index}`;
      filters.push(
        `[${outputLabel}][${splitLabels[index]}]acrossfade=d=${ffmpegNumber(crossfadeSeconds)}:c1=tri:c2=tri[${nextLabel}]`,
      );
      outputLabel = nextLabel;
    }
    const trimmedLabel = `${prefix}looped`;
    filters.push(
      `[${outputLabel}]atrim=duration=${ffmpegNumber(durationSeconds)},asetpts=PTS-STARTPTS[${trimmedLabel}]`,
    );
    return { filters, outputLabel: trimmedLabel };
  }
  if (track.loop && repeatCount > 1) {
    const smoothingSeconds = Math.min(Math.max(0.005, crossfadeSeconds || 0.06), sourceSpanSeconds / 4);
    const seamGain =
      smoothingSeconds > 0
        ? `if(lt(mod(t\,${ffmpegNumber(sourceSpanSeconds)})\,${ffmpegNumber(smoothingSeconds)})\,mod(t\,${ffmpegNumber(sourceSpanSeconds)})/${ffmpegNumber(smoothingSeconds)}\,if(gt(mod(t\,${ffmpegNumber(sourceSpanSeconds)})\,${ffmpegNumber(sourceSpanSeconds - smoothingSeconds)})\,(${ffmpegNumber(sourceSpanSeconds)}-mod(t\,${ffmpegNumber(sourceSpanSeconds)}))/${ffmpegNumber(smoothingSeconds)}\,1))`
        : "1";
    const outputLabel = `${prefix}looped`;
    return {
      filters: [
        `${baseChain},aloop=loop=-1:size=${Math.max(1, Math.ceil(sourceSpanSeconds * 48_000))}:start=0,atrim=duration=${ffmpegNumber(durationSeconds)},volume='${seamGain}':eval=frame,asetpts=PTS-STARTPTS[${outputLabel}]`,
      ],
      outputLabel,
    };
  }
  const outputLabel = `${prefix}source`;
  return { filters: [`${baseChain},atrim=duration=${ffmpegNumber(durationSeconds)}[${outputLabel}]`], outputLabel };
}

function watermarkAlphaExpression(settings: WatermarkSettings): string {
  const phase = `mod(t-${ffmpegNumber(settings.startSeconds)},${ffmpegNumber(settings.intervalSeconds)})`;
  const visible = ffmpegNumber(settings.visibleDurationSeconds);
  const fadeIn = settings.fadeInSeconds;
  const fadeOut = settings.fadeOutSeconds;
  let envelope = "1";
  if (fadeIn > 0 && fadeOut > 0)
    envelope = `if(lt(${phase},${ffmpegNumber(fadeIn)}),${phase}/${ffmpegNumber(fadeIn)},if(lt(${phase},${ffmpegNumber(settings.visibleDurationSeconds - fadeOut)}),1,(${visible}-${phase})/${ffmpegNumber(fadeOut)}))`;
  else if (fadeIn > 0) envelope = `if(lt(${phase},${ffmpegNumber(fadeIn)}),${phase}/${ffmpegNumber(fadeIn)},1)`;
  else if (fadeOut > 0)
    envelope = `if(lt(${phase},${ffmpegNumber(settings.visibleDurationSeconds - fadeOut)}),1,(${visible}-${phase})/${ffmpegNumber(fadeOut)})`;
  return `${ffmpegNumber(settings.textOpacityPercent / 100)}*${envelope}`;
}

export function buildWatermarkFilterChain(
  settings: WatermarkSettings,
  width: number,
  height: number,
  resources: WatermarkRenderResources,
): string {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0)
    throw new Error("浮水印輸出解析度無效。");
  const normalized = normalizeWatermarkSettings(settings);
  const scale = height / 1080;
  const margin = Math.max(6, Math.round(normalized.safeMargin1080p * scale));
  const boxBorder = Math.max(4, Math.round(18 * scale));
  const shadow = Math.max(1, Math.round(3 * scale));
  const phase = `mod(t-${ffmpegNumber(normalized.startSeconds)},${ffmpegNumber(normalized.intervalSeconds)})`;
  const enable = `gte(t,${ffmpegNumber(normalized.startSeconds)})*lt(${phase},${ffmpegNumber(normalized.visibleDurationSeconds)})`;
  const alpha = watermarkAlphaExpression(normalized);
  const draw = (
    item: WatermarkSettings["chinese"],
    textFilePath: string,
    fontFilePath: string,
    shadowOpacity: number,
  ) => {
    const x = item.position === "LOWER_LEFT" ? margin.toString() : `w-text_w-${margin}`;
    const fontSize = Math.max(10, Math.round(item.fontSize1080p * scale));
    const lineSpacing = item.layout === "STACKED_TWO_LINES" ? Math.round(-15 * scale) : 0;
    return `drawtext=fontfile='${escapeFfmpegFilterPath(fontFilePath)}':textfile='${escapeFfmpegFilterPath(textFilePath)}':expansion=none:reload=0:fontcolor=white:fontsize=${fontSize}:line_spacing=${lineSpacing}:x=${x}:y=h-text_h-${margin}:box=1:boxcolor=black@${ffmpegNumber(normalized.boxOpacityPercent / 100)}:boxborderw=${boxBorder}:shadowcolor=black@${ffmpegNumber(shadowOpacity)}:shadowx=${shadow}:shadowy=${shadow}:alpha='${alpha}':enable='${enable}'`;
  };
  return `${draw(normalized.chinese, resources.chineseTextFilePath, resources.chineseFontFilePath, 0.65)},${draw(normalized.english, resources.englishTextFilePath, resources.englishFontFilePath, 0.55)}`;
}

function localZoomSegments(
  input: ConcatInput,
): Array<ZoomSegment & { localStartSeconds: number; localEndSeconds: number }> {
  const sourceStartMs = input.startMs ?? 0;
  const sourceEndMs = sourceStartMs + input.durationMs;
  return (input.zoomSegments ?? [])
    .filter(
      (segment) =>
        segment.endMs > sourceStartMs &&
        segment.startMs < sourceEndMs &&
        (segment.zoomPercent > 100 || (segment.enhancementPreset ?? DEFAULT_ZOOM_ENHANCEMENT_PRESET) !== "OFF"),
    )
    .map((segment) => ({
      ...segment,
      localStartSeconds: Math.max(0, segment.startMs - sourceStartMs) / 1000,
      localEndSeconds: Math.min(input.durationMs, segment.endMs - sourceStartMs) / 1000,
    }));
}

const ZOOM_ENHANCEMENT_FILTERS: Record<Exclude<ZoomEnhancementPreset, "OFF">, { denoise: string; sharpen: string }> = {
  BALANCED: { denoise: "hqdn3d=1.2:1.0:2.0:1.6", sharpen: "unsharp=5:5:0.45:5:5:0" },
  DETAIL: { denoise: "hqdn3d=0.8:0.6:1.2:1.0", sharpen: "unsharp=5:5:0.7:5:5:0" },
  DENOISE: { denoise: "hqdn3d=2.2:1.8:3.2:2.6", sharpen: "unsharp=5:5:0.25:5:5:0" },
};

function zoomExpression(
  segments: ReturnType<typeof localZoomSegments>,
  value: (segment: ZoomSegment) => number,
  fallback: number,
): string {
  return segments.reduceRight(
    (next, segment) =>
      `if(between(in_time,${ffmpegNumber(segment.localStartSeconds)},${ffmpegNumber(segment.localEndSeconds)}),${ffmpegNumber(value(segment))},${next})`,
    ffmpegNumber(fallback),
  );
}

/**
 * True when a picture-only read would start counting at the first picture instead of the start of the file. Reading a
 * little sound along prevents that. It is part of the graph, as a second output would stop FFmpeg's progress report.
 */
const pictureHidesItsStart = (input: ConcatInput) =>
  !input.isImage &&
  input.hasAudio &&
  (input.startMs ?? 0) < LATEST_PICTURE_START_MS &&
  needsPictureRead(input.sourcePath);
const ONE_SAMPLE_OF_SOUND = "atrim=end_sample=1,anullsink";
/**
 * A clip that starts later than this is past its first picture. Reading its sound too would only cost memory: FFmpeg
 * keeps every decoded picture until the sound delivers something, which never happens where the sound has ended.
 */
const LATEST_PICTURE_START_MS = 3_000;

/** Cuts the shared Shorts frame out of the upright picture: the same rectangle as shortsCropRect(), on even pixels. */
export function shortsCropFilter(framing: ShortsFraming): string {
  const { sizePercent, centerXPercent, centerYPercent } = normalizeShortsFraming(framing);
  const width = `min(iw\\,ih*9/16)*${ffmpegNumber(sizePercent / 100)}`;
  return [
    `crop=w=2*trunc(${width}/2)`,
    `h=2*trunc(${width}*16/9/2)`,
    `x=max(0\\,min(iw-ow\\,iw*${ffmpegNumber(centerXPercent / 100)}-ow/2))`,
    `y=max(0\\,min(ih-oh\\,ih*${ffmpegNumber(centerYPercent / 100)}-oh/2))`,
  ].join(":");
}

export function buildConcatFilterGraph(
  inputs: ConcatInput[],
  transitionSeconds: TransitionDurationSec,
  resolution: PreviewResolution,
  bgmInputs: BgmRenderInput[] = [],
  sourceAudioVolumePercent: number = DEFAULT_SOURCE_AUDIO_VOLUME_PERCENT,
  portrait = false,
  rawAudioProtection?: AudioProtectionOptions,
  options: ConcatFilterBuildOptions = {},
): ConcatFilterPlan {
  if (inputs.length < 1) throw new Error("至少需要一個影片或照片片段才能產出預覽。");
  if (!TRANSITIONS.has(transitionSeconds)) throw new Error("疊化秒數只支援 0.3、0.5 或 0.7 秒。");
  if (!RESOLUTION_NAMES.has(resolution)) throw new Error("預覽解析度只支援 360p、480p、720p、1080p、1440p 或 4K。");
  const audioProtection = validateAudioProtectionOptions(rawAudioProtection);
  const inputsAreNormalized = options.inputsAreNormalized === true;

  const transitionMs = transitionSeconds * 1000;
  for (const input of inputs) {
    if (
      !Number.isFinite(input.durationMs) ||
      input.durationMs < 100 ||
      (inputs.length > 1 && input.durationMs <= transitionMs + 50)
    ) {
      throw new Error(`片段長度必須大於 ${transitionSeconds} 秒，才能建立完整疊化。`);
    }
  }

  const { width, height } = outputDimensions(resolution, portrait);
  const filters: string[] = [];
  const wantVideo = options.streams !== "AUDIO";
  const wantAudio = options.streams !== "VIDEO";
  // Frames count from the clip's IN point like its sound, also when the picture itself starts later.
  const fps = "fps=30000/1001:start_time=0";
  inputs.forEach((input, index) => {
    if (wantVideo) {
      // Segments are joined without re-encoding, and FFmpeg would match each one to the clips it happens to hold. So
      // every clip ends in one range and colour space. A video that names no colour space is taken as BT.709.
      const range = `scale=out_range=tv${input.isImage || input.colorSpace ? ":out_color_matrix=bt709" : ""},setparams=colorspace=bt709`;
      const colorChain = !inputsAreNormalized && input.colorFilters?.length ? `,${input.colorFilters.join(",")}` : "";
      const zooms = inputsAreNormalized || input.isImage || input.mainStartCard ? [] : localZoomSegments(input);
      const baseVideoLabel = zooms.length || input.mainStartCard ? `vbase${index}` : `v${index}`;
      const hardwareDecoded = options.hardwareDecodedInputIndexes?.has(index) === true;
      let sourceVideoLabel = `${index}:v:0`;
      if (!inputsAreNormalized && input.colorSpace) {
        filters.push(`[${sourceVideoLabel}]setparams=colorspace=${input.colorSpace}[vnamed${index}]`);
        sourceVideoLabel = `vnamed${index}`;
      }
      const orientationFilter =
        !inputsAreNormalized && !input.isImage
          ? orientationNormalizationFilter(input.orientationRotationDegrees)
          : undefined;
      if (orientationFilter) {
        const orientedLabel = `voriented${index}`;
        filters.push(`[${sourceVideoLabel}]${orientationFilter}[${orientedLabel}]`);
        sourceVideoLabel = orientedLabel;
      }
      // Hardware decoders deliver NV12 (semi-planar chroma). Convert once to the canonical
      // planar CPU format before split/scale/boxblur. This prevents a successful
      // hardware decode from leaking a corrupt UV surface into only one blurred
      // background branch while the centered foreground still looks valid.
      if (hardwareDecoded) {
        const canonicalLabel = `vplanar${index}`;
        filters.push(`[${sourceVideoLabel}]format=yuv420p[${canonicalLabel}]`);
        sourceVideoLabel = canonicalLabel;
      }
      if (inputsAreNormalized) {
        // Leaf stages already produced exact output resolution/FPS/SAR/pixel format.
        // Repeating scale/fps/pad on every reduction level wastes CPU and buffer memory.
        filters.push(`[${sourceVideoLabel}]setsar=1,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[${baseVideoLabel}]`);
      } else if (portrait && input.shortsFraming?.mode === "CROP" && !input.mainStartCard) {
        filters.push(
          `[${sourceVideoLabel}]${fps},${shortsCropFilter(input.shortsFraming)},scale=${width}:${height}${colorChain},${range},setsar=1,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[${baseVideoLabel}]`,
        );
      } else if (
        !inputsAreNormalized &&
        usesBlurredCanvas(Boolean(input.isPortrait), portrait ? "PORTRAIT_9_16" : "LANDSCAPE_16_9")
      ) {
        filters.push(`[${sourceVideoLabel}]${fps},split=2[pbg${index}][pfg${index}]`);
        filters.push(
          `[pbg${index}]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=luma_radius=min(h\\,w)/30:luma_power=1[blur${index}]`,
        );
        filters.push(
          `[pfg${index}]scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2[front${index}]`,
        );
        filters.push(
          `[blur${index}][front${index}]overlay=(W-w)/2:(H-h)/2${colorChain},${range},setsar=1,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[${baseVideoLabel}]`,
        );
      } else {
        filters.push(
          `[${sourceVideoLabel}]${fps},scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black${colorChain},${range},setsar=1,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[${baseVideoLabel}]`,
        );
      }
      if (zooms.length) {
        const zoom = zoomExpression(zooms, (segment) => segment.zoomPercent / 100, 1);
        const centerX = zoomExpression(zooms, (segment) => segment.centerXPercent / 100, 0.5);
        const centerY = zoomExpression(zooms, (segment) => segment.centerYPercent / 100, 0.5);
        let beforeZoomLabel = baseVideoLabel;
        zooms.forEach((segment, segmentIndex) => {
          const preset = segment.enhancementPreset ?? DEFAULT_ZOOM_ENHANCEMENT_PRESET;
          if (preset === "OFF") return;
          const nextLabel = `vdenoise${index}_${segmentIndex}`;
          const timing = `between(t,${ffmpegNumber(segment.localStartSeconds)},${ffmpegNumber(segment.localEndSeconds)})`;
          filters.push(
            `[${beforeZoomLabel}]${ZOOM_ENHANCEMENT_FILTERS[preset].denoise}:enable='${timing}'[${nextLabel}]`,
          );
          beforeZoomLabel = nextLabel;
        });
        const hasSharpen = zooms.some(
          (segment) => (segment.enhancementPreset ?? DEFAULT_ZOOM_ENHANCEMENT_PRESET) !== "OFF",
        );
        const zoomOutputLabel = hasSharpen ? `vzoom${index}` : `v${index}`;
        filters.push(
          `[${beforeZoomLabel}]zoompan=z='${zoom}':x='(iw-iw/zoom)*${centerX}':y='(ih-ih/zoom)*${centerY}':d=1:s=${width}x${height}:fps=30000/1001,setsar=1,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[${zoomOutputLabel}]`,
        );
        let afterZoomLabel = zoomOutputLabel;
        const sharpened = zooms.filter(
          (segment) => (segment.enhancementPreset ?? DEFAULT_ZOOM_ENHANCEMENT_PRESET) !== "OFF",
        );
        sharpened.forEach((segment, segmentIndex) => {
          const preset = (segment.enhancementPreset ?? DEFAULT_ZOOM_ENHANCEMENT_PRESET) as Exclude<
            ZoomEnhancementPreset,
            "OFF"
          >;
          const nextLabel = segmentIndex === sharpened.length - 1 ? `v${index}` : `vsharpen${index}_${segmentIndex}`;
          const timing = `between(t,${ffmpegNumber(segment.localStartSeconds)},${ffmpegNumber(segment.localEndSeconds)})`;
          filters.push(
            `[${afterZoomLabel}]${ZOOM_ENHANCEMENT_FILTERS[preset].sharpen}:enable='${timing}'[${nextLabel}]`,
          );
          afterZoomLabel = nextLabel;
        });
      }
      if (input.mainStartCard) {
        const card = input.mainStartCard;
        filters.push(
          `[${baseVideoLabel}]tpad=stop_mode=clone:stop_duration=7,trim=duration=${ffmpegNumber(input.durationMs / 1000)},drawbox=x=0:y=0:w=iw:h=ih:color=black@${ffmpegNumber(card.overlayOpacityPercent / 100)}:t=fill,ass=filename='${escapeFfmpegFilterPath(card.assFilePath)}',setsar=1,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v${index}]`,
        );
      }
    }
    if (wantVideo && (!wantAudio || input.reducedVoicePath) && pictureHidesItsStart(input))
      filters.push(`[${index}:a:0]${ONE_SAMPLE_OF_SOUND}`);
    if (!wantAudio) return;
    if (input.isImage && input.photoSoundEnabled && input.photoSoundInputIndex !== undefined) {
      filters.push(
        `[${input.photoSoundInputIndex}:a:0]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,volume=0.7,apad,atrim=duration=${ffmpegNumber(input.durationMs / 1000)},asetpts=PTS-STARTPTS[a${index}]`,
      );
    } else if (input.hasAudio) {
      const startMs = input.startMs ?? 0;
      const localSegments = (inputsAreNormalized ? [] : (input.volumeSegments ?? []))
        .map((segment) => ({
          start: Math.max(0, segment.startMs - startMs) / 1000,
          end: Math.min(input.durationMs, segment.endMs - startMs) / 1000,
          gain: segment.volumePercent / 100,
        }))
        .filter((segment) => segment.end > segment.start);
      const volumeExpression = localSegments.reduceRight(
        (fallback, segment) =>
          `if(between(t,${ffmpegNumber(segment.start)},${ffmpegNumber(segment.end)}),${ffmpegNumber(segment.gain)},${fallback})`,
        ffmpegNumber(inputsAreNormalized ? 1 : sourceAudioVolumePercent / 100),
      );
      const applyPerInputProtection = audioProtection.enabled && !inputsAreNormalized;
      const audioInputIndex = input.reducedVoicePath
        ? inputs.length +
          inputs.filter((item) => item.photoSoundInputIndex !== undefined).length +
          bgmInputs.length +
          (options.timedSfxInputs?.length ?? 0) +
          inputs.slice(0, index).filter((item) => item.reducedVoicePath).length
        : index;
      const initialAudioLabel = applyPerInputProtection ? `abase${index}` : `a${index}`;
      filters.push(
        inputsAreNormalized
          ? `[${index}:a:0]apad,atrim=duration=${ffmpegNumber(input.durationMs / 1000)},asetpts=PTS-STARTPTS[${initialAudioLabel}]`
          : `[${audioInputIndex}:a:0]${soundOnClipTime()},aformat=sample_rates=48000:channel_layouts=stereo,volume='${volumeExpression}':eval=frame,apad,atrim=duration=${ffmpegNumber(input.durationMs / 1000)},asetpts=PTS-STARTPTS[${initialAudioLabel}]`,
      );
      if (applyPerInputProtection) {
        let protectedLabel = initialAudioLabel;
        // With the AI option the voices are already lower in the file that is read here.
        if (audioProtection.autoDuckVoiceAndSuddenSounds && !audioProtection.aiVoiceSeparation) {
          const dryFloor = 10 ** (-audioProtection.maxDuckingDb / 20);
          const wetGain = 1 - dryFloor;
          // Speech in real clips reaches the 1–4 kHz detector at about -38 to -54 dBFS on average, so the
          // thresholds are -46 and -58 dBFS. The gap keeps the ambience option meaningful: the lower one also
          // reaches quiet voices, but any steady sound in the band goes down with them.
          const detectorThreshold = audioProtection.preserveDistantCrowdAmbience ? 0.005 : 0.00125;
          const attackMs = audioProtection.preserveSceneMatchedSounds ? 45 : 15;
          const releaseMs = audioProtection.preserveSceneMatchedSounds ? 500 : 320;
          filters.push(`[${protectedLabel}]asplit=2[aband${index}][adet${index}]`);
          filters.push(
            `[aband${index}]acrossover=split=${VOICE_BAND_SPLIT_HZ}:order=4th[alow${index}][amid${index}][ahigh${index}]`,
          );
          filters.push(`[amid${index}]asplit=2[adry${index}][awet${index}]`);
          filters.push(`[adet${index}]highpass=f=1000,lowpass=f=4000[avoice${index}]`);
          filters.push(
            `[awet${index}][avoice${index}]sidechaincompress=threshold=${ffmpegNumber(detectorThreshold)}:ratio=20:attack=${attackMs}:release=${releaseMs}:makeup=1:detection=rms[aducked${index}]`,
          );
          filters.push(`[adry${index}]volume=${ffmpegNumber(dryFloor)}[afloor${index}]`);
          filters.push(`[aducked${index}]volume=${ffmpegNumber(wetGain)}[awetgain${index}]`);
          filters.push(
            `[alow${index}][afloor${index}][awetgain${index}][ahigh${index}]amix=inputs=4:duration=first:dropout_transition=0:normalize=0[aprivacy${index}]`,
          );
          protectedLabel = `aprivacy${index}`;
        }
        if (audioProtection.eqEnabled) {
          filters.push(
            `[${protectedLabel}]equalizer=f=2500:t=q:w=0.8:g=-${ffmpegNumber(audioProtection.eqReductionDb)}[aeq${index}]`,
          );
          protectedLabel = `aeq${index}`;
        }
        filters.push(`[${protectedLabel}]anull[a${index}]`);
      }
    } else {
      filters.push(
        `anullsrc=r=48000:cl=stereo,atrim=duration=${ffmpegNumber(input.durationMs / 1000)},asetpts=PTS-STARTPTS[a${index}]`,
      );
    }
  });

  let accumulatedSeconds = inputs[0].durationMs / 1000 - (options.firstInputLagSeconds ?? 0);
  let videoOutputLabel = "v0";
  let audioOutputLabel = "a0";
  for (let index = 1; index < inputs.length; index += 1) {
    const nextVideoLabel = `vx${index}`;
    const nextAudioLabel = `ax${index}`;
    const cardTransition =
      inputs[index].mainStartCard?.transitionStyle ?? inputs[index - 1].mainStartCard?.transitionStyle;
    if (cardTransition === "HARD_CUT") {
      if (wantVideo) filters.push(`[${videoOutputLabel}][v${index}]concat=n=2:v=1:a=0[${nextVideoLabel}]`);
      if (wantAudio) filters.push(`[${audioOutputLabel}][a${index}]concat=n=2:v=0:a=1[${nextAudioLabel}]`);
      accumulatedSeconds += inputs[index].durationMs / 1000;
    } else {
      const offset = accumulatedSeconds - transitionSeconds;
      const transitionName = cardTransition === "FADE_BLACK" ? "fadeblack" : "fade";
      if (wantVideo)
        filters.push(
          `[${videoOutputLabel}][v${index}]xfade=transition=${transitionName}:duration=${ffmpegNumber(transitionSeconds)}:offset=${ffmpegNumber(offset)}[${nextVideoLabel}]`,
        );
      if (wantAudio)
        filters.push(
          `[${audioOutputLabel}][a${index}]acrossfade=d=${ffmpegNumber(transitionSeconds)}:c1=tri:c2=tri[${nextAudioLabel}]`,
        );
      accumulatedSeconds += inputs[index].durationMs / 1000 - transitionSeconds;
    }
    videoOutputLabel = nextVideoLabel;
    audioOutputLabel = nextAudioLabel;
  }

  const expectedDurationMs = Math.round(accumulatedSeconds * 1000);
  if (!wantAudio)
    return {
      filterGraph: filters.join(";"),
      videoOutputLabel,
      audioOutputLabel: "",
      expectedDurationMs,
      width,
      height,
    };
  const originalAudioLabel = audioOutputLabel;
  const bgmLabels: string[] = [];
  bgmInputs.forEach((track, bgmIndex) => {
    if (track.timelineInMs < 0 || track.timelineInMs >= expectedDurationMs)
      throw new Error(`配樂「${track.fileName}」的開始時間已超出目前影片總時間。`);
    const shutterInputCount = inputs.filter((input) => input.photoSoundInputIndex !== undefined).length;
    const inputIndex = inputs.length + shutterInputCount + bgmIndex;
    const effectiveTimelineOutMs = Math.min(track.timelineOutMs, expectedDurationMs);
    const durationSeconds = (effectiveTimelineOutMs - track.timelineInMs) / 1000;
    const sourceSpanMs = Math.max(1, track.sourceSpanMs ?? track.sourceOutMs - track.sourceInMs);
    const source = buildBgmSourceChain(inputIndex, bgmIndex, track, durationSeconds, sourceSpanMs);
    filters.push(...source.filters);
    const chain = [`[${source.outputLabel}]volume=${ffmpegNumber(track.volumePercent / 100)}`];
    if (track.fadeInMs > 0) chain.push(`afade=t=in:st=0:d=${ffmpegNumber(track.fadeInMs / 1000)}`);
    if (track.fadeOutMs > 0) {
      const effectiveFadeOut = Math.min(track.fadeOutMs / 1000, durationSeconds);
      chain.push(
        `afade=t=out:st=${ffmpegNumber(Math.max(0, durationSeconds - effectiveFadeOut))}:d=${ffmpegNumber(effectiveFadeOut)}`,
      );
    }
    chain.push(
      `adelay=${Math.round(track.timelineInMs)}:all=1`,
      "apad",
      `atrim=duration=${ffmpegNumber(expectedDurationMs / 1000)}[bgm${bgmIndex}]`,
    );
    filters.push(chain.join(","));
    bgmLabels.push(`bgm${bgmIndex}`);
  });
  const sfxLabels: string[] = [];
  const timedSfxInputs = options.timedSfxInputs ?? [];
  const shutterInputCount = inputs.filter((input) => input.photoSoundInputIndex !== undefined).length;
  timedSfxInputs.forEach((event, eventIndex) => {
    if (event.timelineStartMs < 0 || event.timelineStartMs >= expectedDurationMs) return;
    const inputIndex = inputs.length + shutterInputCount + bgmInputs.length + eventIndex;
    const label = `sfx${eventIndex}`;
    filters.push(
      ...soundAt(
        `[${inputIndex}:a:0]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,volume=${ffmpegNumber(event.volumePercent / 100)}`,
        event.timelineStartMs,
        `apad,atrim=duration=${ffmpegNumber(expectedDurationMs / 1000)}[${label}]`,
        label,
      ),
    );
    sfxLabels.push(label);
  });
  // Master bus stays transparent: it only catches true peaks just under the
  // ceiling instead of riding the program. A lower threshold here would erase
  // the contrast created by the per-clip ducking above.
  const finalDynamics = options.skipFinalDynamics
    ? "anull"
    : audioProtection.enabled
      ? `acompressor=threshold=0.891251:ratio=2:attack=15:release=300:makeup=1,alimiter=limit=${ffmpegNumber(10 ** (audioProtection.peakCeilingDb / 20))}:attack=5:release=100`
      : "alimiter=limit=0.95";
  const overlayLabels = [...bgmLabels, ...sfxLabels];
  if (overlayLabels.length) {
    filters.push(
      `[${originalAudioLabel}]${overlayLabels.map((label) => `[${label}]`).join("")}amix=inputs=${overlayLabels.length + 1}:duration=first:dropout_transition=0:normalize=0,${finalDynamics}[aout]`,
    );
    audioOutputLabel = "aout";
  } else {
    filters.push(`[${originalAudioLabel}]${finalDynamics}[aout]`);
    audioOutputLabel = "aout";
  }

  return {
    filterGraph: filters.join(";"),
    videoOutputLabel: wantVideo ? videoOutputLabel : "",
    audioOutputLabel,
    expectedDurationMs,
    width,
    height,
  };
}

/** A clip may hold a segment cut only when its picture chain has no time-dependent filters. */
function segmentCuttable(input: ConcatInput): boolean {
  return !input.mainStartCard && (input.isImage === true || localZoomSegments(input).length === 0);
}

/**
 * Hard cuts join clips by frame count, which the planner cannot predict, so they keep the tree render. So does a
 * run of clips too short to cut inside: one FFmpeg process would have to open far more of them than planned for.
 */
function segmentedSinglePassEligible(
  inputs: ConcatInput[],
  transitionSeconds: TransitionDurationSec,
  maxClipsPerSegment: number,
): boolean {
  if (inputs.some((input) => input.mainStartCard?.transitionStyle === "HARD_CUT")) return false;
  return planSegmentedRender(inputs, transitionSeconds, maxClipsPerSegment).segments.every(
    (segment) => segment.lastClip - segment.firstClip + 1 <= maxClipsPerSegment + 1,
  );
}

export function planSegmentedRender(
  inputs: ConcatInput[],
  transitionSeconds: TransitionDurationSec,
  maxClipsPerSegment: number,
  targetSegmentFrames = SINGLE_PASS_TARGET_SEGMENT_FRAMES,
): SegmentedRenderPlan {
  return planRenderSegments(
    inputs.map((input) => ({ durationMs: input.durationMs, cuttable: segmentCuttable(input) })),
    transitionSeconds,
    { maxClipsPerSegment, targetSegmentFrames },
  );
}

/** The clips one segment decodes: the first is sought to the preroll start, the last stops shortly after the cut. */
export function segmentRenderInputs(
  inputs: ConcatInput[],
  plan: SegmentedRenderPlan,
  segment: RenderSegment,
): ConcatInput[] {
  const frameMs = OUTPUT_FRAME_SECONDS * 1000;
  const members = inputs.slice(segment.firstClip, segment.lastClip + 1);
  return members.map((input, index) => {
    const seekMs = index === 0 ? segment.seekFrames * frameMs : 0;
    let durationMs = input.durationMs - seekMs;
    if (index === members.length - 1) {
      const decodeStartFrame = plan.clipStartFrames[segment.lastClip] + (index === 0 ? segment.seekFrames : 0);
      durationMs = Math.min(durationMs, (segment.endFrame - decodeStartFrame) * frameMs + 1_000);
    }
    return { ...input, startMs: (input.startMs ?? 0) + seekMs, durationMs, photoSoundEnabled: false };
  });
}

/** How many of the next jobs, taken in order, fit in what is left of the TEMP budget. */
function affordableWaveSize(jobBytes: readonly number[], budgetBytes: number): number {
  let total = 0;
  const tooMany = jobBytes.findIndex((bytes) => (total += bytes) > budgetBytes);
  return tooMany < 0 ? jobBytes.length : tooMany;
}

const PEAK_RESOURCES = [
  "cpuUsagePercent",
  "gpuUsagePercent",
  "gpuEncodeUsagePercent",
  "gpuDecodeUsagePercent",
  "gpuComputeUsagePercent",
  "ffmpegPrivateBytes",
] as const;

/** The latest sample, with the highest load seen so far in place of the current one. */
function peakSystemResources(
  peak: SystemResourceSnapshot | undefined,
  sample: SystemResourceSnapshot,
): SystemResourceSnapshot {
  const highest = PEAK_RESOURCES.map((key) => [key, Math.max(peak?.[key] ?? 0, sample[key] ?? 0)]);
  return { ...sample, ...Object.fromEntries(highest) };
}

/**
 * Picture graph of one segment. `overlays` (subtitles, watermark) run on the
 * global timeline: timestamps are rebuilt from the global frame index first.
 */
export function buildSegmentFilterGraph(
  members: ConcatInput[],
  segment: RenderSegment,
  transitionSeconds: TransitionDurationSec,
  resolution: PreviewResolution,
  portrait: boolean,
  overlays: string[] = [],
  hardwareDecodedInputIndexes?: ReadonlySet<number>,
): { filterGraph: string; videoOutputLabel: string } {
  const plan = buildConcatFilterGraph(members, transitionSeconds, resolution, [], 100, portrait, undefined, {
    ...(hardwareDecodedInputIndexes?.size ? { hardwareDecodedInputIndexes } : {}),
    streams: "VIDEO",
    firstInputLagSeconds: segment.firstClipLagSeconds,
  });
  const chain = [
    `trim=start_frame=${segment.prerollFrames}:end_frame=${segment.prerollFrames + segment.endFrame - segment.startFrame}`,
    "setpts=PTS-STARTPTS",
    `setpts=(N+${segment.startFrame})*1001/30000/TB`,
    ...overlays,
    "setpts=PTS-STARTPTS",
  ];
  return {
    filterGraph: `${plan.filterGraph};[${plan.videoOutputLabel}]${chain.join(",")}[vseg]`,
    videoOutputLabel: "vseg",
  };
}

const audioPassReadsSource = (input: ConcatInput) => !input.isImage && input.hasAudio && !input.reducedVoicePath;

/** Inputs of the timeline audio pass: video streams are skipped and silent/photo clips open no file. */
function buildAudioPassInputArguments(inputs: ConcatInput[], photoSoundPath: string | undefined): string[] {
  return [
    ...inputs.flatMap((input) =>
      !audioPassReadsSource(input)
        ? ["-f", "lavfi", "-t", "0.1", "-i", "anullsrc=r=48000:cl=stereo"]
        : [
            "-ss",
            ffmpegNumber((input.startMs ?? 0) / 1000),
            "-t",
            ffmpegNumber(Math.min(input.durationMs, input.mainStartCard?.sourceDurationMs ?? input.durationMs) / 1000),
            ...(needsPictureRead(input.sourcePath) ? [] : ["-vn"]),
            "-i",
            input.sourcePath,
          ],
    ),
    ...inputs.filter((input) => input.photoSoundEnabled).flatMap(() => ["-i", photoSoundPath!]),
    ...reducedVoiceArguments(inputs),
  ];
}

function concatListFileContent(paths: string[]): string {
  return paths.map((item) => `file '${item.replaceAll("'", "'\\''")}'\n`).join("");
}

function parseProgressTime(line: string): number | undefined {
  const [key, rawValue] = line.trim().split("=", 2);
  if ((key === "out_time_us" || key === "out_time_ms") && /^\d+$/.test(rawValue ?? "")) {
    return Math.max(0, Math.round(Number(rawValue) / 1000));
  }
  if (key !== "out_time") return undefined;
  const match = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(rawValue ?? "");
  if (!match) return undefined;
  return Math.round((Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000);
}

export type FfmpegProgressRunner = (
  executable: string,
  args: string[],
  expectedDurationMs: number,
  signal: AbortSignal | undefined,
  onProgress: (progress: ConcatRenderProgress) => void,
  context?: FfmpegRunContext,
) => Promise<void | { cancelled: boolean; outTimeMs: number }>;

export interface FfmpegRunContext {
  outputPath: string;
  workingPaths?: string[];
  currentSegment?: string;
  segmentIndex?: number;
  segmentCount?: number;
  onProcessStarted?(pid: number): void;
  onProcessFinished?(pid: number): void;
  getActiveProcessIds?(): number[];
  encoderName?: string;
  decoderName?: string;
  onResourceSnapshot?(snapshot: Awaited<ReturnType<typeof captureSystemResources>>): void | Promise<void>;
}

export function runFfmpegWithProgress(
  executable: string,
  args: string[],
  expectedDurationMs: number,
  signal: AbortSignal | undefined,
  onProgress: (progress: ConcatRenderProgress) => void,
  context?: FfmpegRunContext,
): Promise<{ cancelled: boolean; outTimeMs: number }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("串連預覽已取消。", "AbortError"));
      return;
    }

    const child = registerChild(
      spawn(executable, args, {
        shell: false,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      }),
    );
    // FFmpeg may already have exited when we send "q"; the resulting EPIPE is an async stdin error and is harmless.
    child.stdin.on("error", () => {});
    let stdoutBuffer = "";
    let stderr = "";
    let outTimeMs = 0;
    let cancellationRequested = false;
    let forceKillTimer: ReturnType<typeof setTimeout> | undefined;
    let resourceTimer: ReturnType<typeof setInterval> | undefined;
    // Aborted as soon as the child exits so an in-flight PowerShell sample cannot stall completion/cancel.
    const resourceSampleController = new AbortController();
    // Only the telemetry callback (which may save a checkpoint) is awaited at close; see the close handler.
    let resourceCallbackPromise: Promise<void> = Promise.resolve();
    let latestResources: Awaited<ReturnType<typeof captureSystemResources>> | undefined;
    let resourceSampleActive = false;
    let latestFps: number | undefined;
    let latestSpeed: number | undefined;
    let smoothedSpeed: number | undefined;
    let resourceStopError: Error | undefined;
    let processError: Error | undefined;
    let processExited = false;
    let stopRequested = false;
    const progressStartedAt = Date.now();

    if (child.pid) context?.onProcessStarted?.(child.pid);

    const forceKill = () => {
      if (processExited) return;
      try {
        child.kill();
      } catch {
        // A child may already have exited; its close event owns settlement.
      }
    };
    const requestStop = () => {
      if (processExited || stopRequested) return;
      stopRequested = true;
      cancellationRequested = true;
      try {
        child.stdin.write("q\n");
        child.stdin.end();
      } catch {
        forceKill();
      }
      forceKillTimer = setTimeout(forceKill, 8_000);
    };

    const sampleResources = async () => {
      if (processExited || resourceSampleActive || !child.pid || !context) return;
      resourceSampleActive = true;
      try {
        const captured = await captureSystemResources(context.outputPath, {
          signal: resourceSampleController.signal,
          ffmpegPids: context.getActiveProcessIds?.() ?? [child.pid],
          currentJobs: context.getActiveProcessIds?.().length ?? 1,
          ffmpegFps: latestFps,
          ffmpegSpeed: latestSpeed,
          encoderName: context.encoderName,
          decoderName: context.decoderName,
          workingPaths: context.workingPaths,
          tempPath: context.workingPaths?.[0],
        });
        // A sample that finished after the child exited is a no-op: it must not save a stale PENDING checkpoint.
        if (processExited) return;
        latestResources = captured;
        const callback = Promise.resolve(context.onResourceSnapshot?.(captured));
        resourceCallbackPromise = callback.then(undefined, () => undefined);
        await callback;
      } catch (error) {
        if (error instanceof DiskSpacePauseError && !resourceStopError && !processExited) {
          resourceStopError = error;
          requestStop();
        }
        // Ordinary telemetry failures are diagnostic only. A deliberate
        // DiskSpacePauseError requests a graceful FFmpeg stop before ENOSPC.
      } finally {
        resourceSampleActive = false;
      }
    };
    if (context) {
      void sampleResources();
      resourceTimer = setInterval(() => {
        if (!resourceSampleActive) void sampleResources();
      }, 15_000);
    }

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? "";
      for (const line of lines) {
        const parsed = parseProgressTime(line);
        if (parsed !== undefined) outTimeMs = Math.max(outTimeMs, parsed);
        if (line.startsWith("fps=")) {
          const value = Number(line.slice(4));
          if (Number.isFinite(value)) latestFps = value;
        }
        if (line.startsWith("speed=")) {
          const value = Number(line.slice(6).replace(/x$/i, ""));
          if (Number.isFinite(value) && value > 0) {
            latestSpeed = value;
            // Startup probes, decoder warm-up and first filter buffers make the
            // early speed value noisy. Recalibrate ETA only after 30 seconds,
            // then use an EMA so a single complex transition cannot make it jump.
            if (Date.now() - progressStartedAt >= 30_000)
              smoothedSpeed = smoothedSpeed === undefined ? value : smoothedSpeed * 0.75 + value * 0.25;
          }
        }
        if (line.startsWith("progress=")) {
          onProgress({
            phase: "RENDERING",
            percent: Math.min(99, Math.max(0, (outTimeMs / expectedDurationMs) * 100)),
            outTimeMs,
            expectedDurationMs,
            ...(context?.currentSegment ? { currentSegment: context.currentSegment } : {}),
            ...(context?.segmentIndex ? { segmentIndex: context.segmentIndex } : {}),
            ...(context?.segmentCount ? { segmentCount: context.segmentCount } : {}),
            estimatedRemainingMs: Math.max(0, (expectedDurationMs - outTimeMs) / Math.max(0.01, smoothedSpeed ?? 1)),
            ...(latestResources ? { resourceUsage: latestResources } : {}),
          });
        }
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr = `${stderr}${chunk}`.slice(-24_000);
    });

    const onAbort = requestStop;
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort(); // covers synchronous abort during process-start callback
    const stopMonitoring = () => {
      processExited = true;
      resourceSampleController.abort();
      if (forceKillTimer) clearTimeout(forceKillTimer);
      if (resourceTimer) clearInterval(resourceTimer);
      signal?.removeEventListener("abort", onAbort);
    };
    child.once("error", (error) => {
      processError = error;
    });
    child.once("exit", stopMonitoring);
    // exit can precede the final stderr/progress bytes. close is emitted only
    // after the child's stdio has closed (also after a failed spawn).
    child.once("close", async (code) => {
      stopMonitoring();
      // Do not publish/discard a completed checkpoint while a telemetry callback that
      // already started can still save a stale PENDING snapshot behind it. The slow
      // PowerShell probe itself is aborted by stopMonitoring and never awaited; a
      // probe finishing later is a no-op (processExited), so close is not delayed.
      await resourceCallbackPromise;
      if (child.pid) context?.onProcessFinished?.(child.pid);
      if (resourceStopError) {
        reject(resourceStopError);
      } else if (cancellationRequested || signal?.aborted) {
        resolve({ cancelled: true, outTimeMs });
      } else if (processError) {
        reject(processError);
      } else if (code === 0) {
        resolve({ cancelled: false, outTimeMs: expectedDurationMs });
      } else {
        const detail = stderr.trim().split(/\r?\n/).slice(-6).join(" ");
        reject(new Error(`FFmpeg 串連失敗${detail ? `：${detail}` : "。"}`));
      }
    });
  });
}

export function buildVideoCodecArgs(videoCodec: RenderVideoCodec): string[] {
  if (videoCodec === "H264_NVENC")
    return ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "23", "-b:v", "0", "-profile:v", "high"];
  if (videoCodec === "H265_NVENC")
    return ["-c:v", "hevc_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "25", "-b:v", "0", "-tag:v", "hvc1"];
  if (videoCodec === "H265_QSV")
    return ["-c:v", "hevc_qsv", "-preset", "medium", "-global_quality", "27", "-tag:v", "hvc1"];
  if (videoCodec === "H264_QSV")
    return ["-c:v", "h264_qsv", "-preset", "medium", "-global_quality", "25", "-profile:v", "high"];
  if (videoCodec === "H265") return ["-c:v", "libx265", "-preset", "veryfast", "-crf", "27", "-tag:v", "hvc1"];
  if (videoCodec === "H264") return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "25", "-profile:v", "high"];
  throw new Error("影片編碼格式無效。只支援 NVIDIA NVENC、Intel QSV 或 CPU H.265／H.264。");
}

function buildIntermediateVideoCodecArgs(
  videoCodec: RenderVideoCodec,
  resolution: PreviewResolution = "1080P",
  resourceProfile: RenderResourceProfile = "BALANCED",
): string[] {
  const rate = intermediateBitrateArgs(resolution, resourceProfile);
  if (videoCodec === "H264_NVENC" || videoCodec === "H265_NVENC")
    return [
      "-c:v",
      "h264_nvenc",
      "-preset",
      "p4",
      "-rc",
      "vbr",
      "-cq",
      "20",
      "-b:v",
      rate.bitrate,
      "-maxrate",
      rate.maxrate,
      "-bufsize",
      rate.bufsize,
      "-profile:v",
      "high",
    ];
  if (videoCodec === "H265_QSV" || videoCodec === "H264_QSV")
    return [
      "-c:v",
      "h264_qsv",
      "-preset",
      "medium",
      "-global_quality",
      "20",
      "-b:v",
      rate.bitrate,
      "-maxrate",
      rate.maxrate,
      "-bufsize",
      rate.bufsize,
      "-profile:v",
      "high",
    ];
  return [
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    "-maxrate",
    rate.maxrate,
    "-bufsize",
    rate.bufsize,
    "-profile:v",
    "high",
  ];
}

function encoderName(videoCodec: RenderVideoCodec, intermediate = false): string {
  if (intermediate) {
    if (videoCodec.endsWith("_NVENC")) return "h264_nvenc";
    return videoCodec.endsWith("_QSV") ? "h264_qsv" : "libx264";
  }
  if (videoCodec === "H264_NVENC") return "h264_nvenc";
  if (videoCodec === "H265_NVENC") return "hevc_nvenc";
  if (videoCodec === "H265_QSV") return "hevc_qsv";
  if (videoCodec === "H264_QSV") return "h264_qsv";
  return videoCodec === "H265" ? "libx265" : "libx264";
}

function qsvDecodeEligible(input: ConcatInput): boolean {
  if (input.isImage) return false;
  const codec = (input.sourceVideoCodec ?? "").toLowerCase();
  return codec.includes("h264") || codec.includes("avc") || codec.includes("hevc") || codec.includes("h265");
}

export function hardwareDecodeIndexes(inputs: ConcatInput[], enabled: boolean, outputPortrait = false): Set<number> {
  return new Set(
    enabled
      ? inputs
          .map((input, index) => {
            if (!qsvDecodeEligible(input)) return -1;
            const needsExplicitRotation = Boolean(orientationNormalizationFilter(input.orientationRotationDegrees));
            const usesBlurredFill = usesBlurredCanvas(
              Boolean(input.isPortrait),
              outputPortrait ? "PORTRAIT_9_16" : "LANDSCAPE_16_9",
            );
            // On this Intel HD 530/QSV path, a rotated 4K NV12 surface can
            // complete without an FFmpeg error yet carry corrupt chroma into
            // the blurred-fill branch. Decode only this risky combination on
            // CPU; hardware encode remains enabled for the stage.
            return needsExplicitRotation && usesBlurredFill ? -1 : index;
          })
          .filter((index) => index >= 0)
      : [],
  );
}

function hardwareDecodeBackendFor(videoCodec: RenderVideoCodec): HardwareDecodeBackend | undefined {
  if (videoCodec.endsWith("_NVENC")) return "CUDA";
  if (videoCodec.endsWith("_QSV")) return "D3D11";
  return undefined;
}

function decoderName(indexes: ReadonlySet<number>, backend?: HardwareDecodeBackend): string {
  if (!indexes.size || !backend) return "CPU software decode";
  return backend === "CUDA" ? "NVIDIA CUDA/NVDEC（失敗自動回退 CPU）" : "Windows D3D11（失敗自動回退 CPU）";
}

function isHardwareDecodeFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /qsv|mfx|d3d11|dxva|cuda|nvdec|cuvid|hwaccel|hwdownload|hardware device|hardware accelerator failed|decode error rate|device creation|unsupported.*device/i.test(
    message,
  );
}

function withLocalPhotoSoundIndexes(inputs: ConcatInput[]): ConcatInput[] {
  let nextInputIndex = inputs.length;
  return inputs.map((input) => ({
    ...input,
    photoSoundInputIndex: input.photoSoundEnabled ? nextInputIndex++ : undefined,
  }));
}

export function buildInputArguments(
  inputs: ConcatInput[],
  photoSoundPath: string | undefined,
  bgmInputs: BgmRenderInput[],
  timedSfxInputs: InsertionSfxEvent[] = [],
  hardwareDecodeIndexes: ReadonlySet<number> = new Set(),
  hardwareDecodeBackend: HardwareDecodeBackend = "D3D11",
) {
  return [
    // One picture that the hardware could not decode would be replaced by the one before it, without an error.
    ...(hardwareDecodeIndexes.size ? ["-max_error_rate", "0"] : []),
    ...inputs.flatMap((input, inputIndex) =>
      input.isImage
        ? [
            "-loop",
            "1",
            "-framerate",
            "30000/1001",
            "-t",
            ffmpegNumber(input.durationMs / 1000),
            "-i",
            input.sourcePath,
          ]
        : [
            ...(hardwareDecodeIndexes.has(inputIndex)
              ? // Not "qsv": its decoder gives frames after a seek a time that is a few frames too late.
                ["-hwaccel", hardwareDecodeBackend === "CUDA" ? "cuda" : "d3d11va"]
              : []),
            "-ss",
            ffmpegNumber((input.startMs ?? 0) / 1000),
            "-t",
            ffmpegNumber(Math.min(input.durationMs, input.mainStartCard?.sourceDurationMs ?? input.durationMs) / 1000),
            "-noautorotate",
            "-i",
            input.sourcePath,
          ],
    ),
    ...inputs.filter((input) => input.photoSoundEnabled).flatMap(() => ["-i", photoSoundPath!]),
    ...bgmInputs.flatMap((track) => ["-i", track.sourcePath]),
    ...timedSfxInputs.flatMap(() => ["-i", photoSoundPath!]),
    ...reducedVoiceArguments(inputs),
  ];
}

/** A restored mtime/size alone does not prove a source predates the checkpoint.
 * ctime and birthtime are conservative evidence of writes/replacement/moves. */
export function sourceVersionPrecedesCheckpoint(version: FileVersion, createdAt: string): boolean {
  const checkpointTime = Date.parse(createdAt);
  return Number.isFinite(checkpointTime) && version.ctimeMs <= checkpointTime && version.birthtimeMs <= checkpointTime;
}

function checkpointKey(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
}

function legacyInputCheckpointKey(input: ConcatInput, index: number): string {
  const {
    mainStartCard: card,
    checkpointKey: _newCheckpointKey,
    sourceRenderIdentity: _newSourceIdentity,
    colorSpace: _colorSpace,
    observedSourceVersion: _sourceVersion,
    ...legacyStableInput
  } = input;
  return checkpointKey({
    index,
    ...legacyStableInput,
    ...(card
      ? {
          mainStartCard: {
            durationSeconds: card.durationSeconds,
            line1: card.line1,
            line2: card.line2,
            line1FontSize1080p: card.line1FontSize1080p,
            line2FontSize1080p: card.line2FontSize1080p,
            lineGap1080p: card.lineGap1080p,
            overlayOpacityPercent: card.overlayOpacityPercent,
            transitionStyle: card.transitionStyle,
            sourceDurationMs: card.sourceDurationMs,
            // Older versions knew two lines and one font; anything more never matches their segments.
            ...(card.line3 || card.line4 || card.lineFonts ? { text: card.assText } : {}),
          },
        }
      : {}),
  });
}

function legacyLevelOneIdsForProject(
  project: ProjectManifest,
  request: ConcatRenderRequest,
  maximumInputs: number,
): string[] | undefined {
  if (request.purpose !== "CONCAT" || !request.clipSelections?.length) return undefined;
  const intro = introSegmentsForOutput(project.introSegments, project.introSegmentMaxDurationMs);
  const assetsById = new Map(project.sources.map((asset) => [asset.id, asset]));
  const selectedColorPreset = colorPreset(project.colorSettings.introPresetId);
  const inputs: ConcatInput[] = request.orderedAssetIds.map((assetId, index) => {
    const asset = assetsById.get(assetId);
    const range = request.clipSelections![index];
    if (!asset || !range || range.assetId !== asset.id || asset.metadataState !== "READY")
      throw new Error("Current Project does not match checkpoint selections.");
    const isIntro = Boolean(request.prependIntro) && index < intro.length;
    const startMs = Math.round(range.inMs);
    const durationMs = Math.round(range.outMs) - startMs;
    return {
      sourcePath: asset.sourcePath,
      sourceVideoCodec: asset.mediaInfo?.videoCodec,
      assetId: asset.id,
      startMs,
      durationMs,
      hasAudio: asset.kind === "VIDEO" && Boolean(asset.mediaInfo?.audioCodec),
      isImage: asset.kind === "IMAGE",
      isPortrait: asset.mediaInfo?.isPortrait,
      orientationRotationDegrees: asset.mediaInfo?.rotationDegrees,
      photoSoundEnabled: false,
      ...(isIntro
        ? { insertionAudioInstanceId: intro[index]?.id, insertionAudioScope: "INTRO" as const }
        : range.mediaInsertionId
          ? { insertionAudioInstanceId: range.mediaInsertionId, insertionAudioScope: "MAIN" as const }
          : {}),
      volumeSegments: asset.volumeSegments ?? [],
      zoomSegments: asset.zoomSegments ?? [],
      colorFilters: isIntro || project.colorSettings.applyToMain ? [...selectedColorPreset.ffmpegFilters] : [],
    };
  });
  const mainStartCard = request.prependIntro
    ? validateMainStartCardOptions(request.mainStartCard ?? DEFAULT_MAIN_START_CARD_OPTIONS)
    : undefined;
  if (mainStartCard) {
    const firstMain = inputs[intro.length];
    const introIndex = mainStartCard.backgroundIntroSegmentId
      ? intro.findIndex((segment) => segment.id === mainStartCard.backgroundIntroSegmentId)
      : -1;
    const background = introIndex >= 0 ? inputs[introIndex] : firstMain;
    if (!background) return undefined;
    inputs.splice(intro.length, 0, {
      ...background,
      durationMs: mainStartCard.durationSeconds * 1000,
      hasAudio: false,
      photoSoundEnabled: false,
      volumeSegments: [],
      zoomSegments: [],
      mainStartCard: {
        ...mainStartCard,
        sourceDurationMs: background.durationMs,
        assFilePath: "",
        assText: "",
      },
    });
  }
  const leafKeys = inputs.map(legacyInputCheckpointKey);
  const ids: string[] = [];
  for (let index = 0; index < leafKeys.length; index += maximumInputs)
    ids.push(
      checkpointKey({
        segmentPipelineVersion: 2,
        level: 0,
        inputs: leafKeys.slice(index, index + maximumInputs),
        transitionSeconds: request.transitionSeconds,
        resolution: request.resolution,
        portrait: false,
      }),
    );
  return ids;
}

function canonicalSerialize(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(normalize);
    if (!item || typeof item !== "object") return item;
    return Object.fromEntries(
      Object.entries(item as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, normalize(entry)]),
    );
  };
  return JSON.stringify(normalize(value));
}

function renderRequestSignature(projectId: string, projectUpdatedAt: string, request: ConcatRenderRequest): string {
  const {
    outputToken: _outputToken,
    resourceWarningAcknowledged: _ack,
    resumeCheckpointId: _resume,
    renderTemporaryFolder: _renderTemporaryFolder,
    tempLocations: _tempLocations,
    tempLocationSelection: _tempLocationSelection,
    estimatedPeakDiskBytes: _estimatedPeakDiskBytes,
    estimatedFinalOutputBytes: _estimatedFinalOutputBytes,
    ...stable
  } = request;
  return createHash("sha256")
    .update(
      canonicalSerialize({
        projectId,
        projectUpdatedAt,
        orientationNormalizerVersion: ORIENTATION_NORMALIZER_VERSION,
        request: stable,
      }),
    )
    .digest("hex")
    .toUpperCase();
}

function projectWithoutInsertionAudio(project: ProjectManifest, request: ConcatRenderRequest): unknown {
  const {
    schemaVersion: _schemaVersion,
    name: _name,
    sourcePolicy: _sourcePolicy,
    previewPolicy: _previewPolicy,
    previewerVersion: _previewerVersion,
    sortMode: _sortMode,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    pendingAssetIds: _pendingAssetIds,
    placementDecisions: _placementDecisions,
    recentMainRemovals: _recentMainRemovals,
    introExcludedSegmentIds: _introExcludedSegmentIds,
    recentIntroRemovals: _recentIntroRemovals,
    recentBgmRemovals: _recentBgmRemovals,
    aiStoryContext: _aiStoryContext,
    aiPublishAssets: _aiPublishAssets,
    introAnalysisResult: _introAnalysisResult,
    musicSuggestionResult: _musicSuggestionResult,
    timelineRevision: _timelineRevision,
    subtitleTimelineRevision: _subtitleTimelineRevision,
    mainTimelineRevision: _mainTimelineRevision,
    introTimelineRevision: _introTimelineRevision,
    mainSubtitleReviewRevision: _mainSubtitleReviewRevision,
    introSubtitleReviewRevision: _introSubtitleReviewRevision,
    photoSoundDelayMs: _photoSoundDelayMs,
    // Only Shorts use the frame, and their request carries it.
    shortsFraming: _shortsFraming,
    ...stable
  } = structuredClone(project);
  const mutable = stable as unknown as Record<string, any>;
  mutable.mediaInsertions = mutable.mediaInsertions.map(({ insertionAudio: _audio, ...item }: any) => item);
  mutable.introSegments = mutable.introSegments.map(({ insertionAudio: _audio, ...item }: any) => item);
  mutable.sources = mutable.sources.map(
    ({
      sourcePath: _sourcePath,
      sourceIdentity: _sourceIdentity,
      fileName: _fileName,
      extension: _extension,
      fileCreatedAt: _fileCreatedAt,
      addedAt: _addedAt,
      addedOrder: _addedOrder,
      sourcePolicy: _assetSourcePolicy,
      previewPolicy: _assetPreviewPolicy,
      previewCacheKey: _previewCacheKey,
      metadataState: _metadataState,
      metadataError: _metadataError,
      photoInfoVersion: _photoInfoVersion,
      mediaInfoBefore,
      mainAudioGates: _gates,
      photoSoundEnabled: _sfx,
      dubWithBgm: _dub,
      ...asset
    }: any) =>
      // Measuring a photo again must not make unfinished films useless that do not even show it.
      mediaInfoBefore && !request.orderedAssetIds.includes(asset.id) ? { ...asset, mediaInfo: mediaInfoBefore } : asset,
  );
  mutable.bgmTracks = [];
  mutable.mainStartCue = { enabled: false, durationMs: 0 };
  return mutable;
}

/** Stable signature for picture plus timeline-correct source audio. All post-mix gates/BGM/SFX/final DSP are excluded. */
export function pictureBaseRenderSignature(project: ProjectManifest, request: ConcatRenderRequest): string {
  // Machine limits are not picture content: `runtimePolicy` is derived from the RAM that happens to be free, so
  // keeping it here re-keyed (and discarded) finished segments between two runs of the same project.
  // Which renderer builds the picture is not content either.
  const {
    segmentedSinglePass: _segmentedSinglePass,
    runtimePolicy: _runtimePolicy,
    maximumRenderRamGiB: _maximumRenderRamGiB,
    maximumRenderTempGiB: _maximumRenderTempGiB,
    ...pictureRequest
  } = request;
  return legacyPictureBaseRenderSignature(project, pictureRequest);
}

/** The v0.82–v0.88 hash, which also covered machine limits. Only used to recognise checkpoints written by them. */
export function legacyPictureBaseRenderSignature(project: ProjectManifest, request: ConcatRenderRequest): string {
  const {
    outputToken: _outputToken,
    resourceWarningAcknowledged: _ack,
    resumeCheckpointId: _resume,
    audioProcessing: _audioProcessing,
    includeBgm: _includeBgm,
    bgmScopes: _bgmScopes,
    shortsBgm: _shortsBgm,
    renderTemporaryFolder: _renderTemporaryFolder,
    tempLocations: _tempLocations,
    tempLocationSelection: _tempLocationSelection,
    estimatedPeakDiskBytes: _estimatedPeakDiskBytes,
    estimatedFinalOutputBytes: _estimatedFinalOutputBytes,
    ...stableRequest
  } = request;
  return createHash("sha256")
    .update(
      canonicalSerialize({
        project: projectWithoutInsertionAudio(project, request),
        request: stableRequest,
        orientationNormalizerVersion: ORIENTATION_NORMALIZER_VERSION,
        baseMasterVersion: "timeline-base-master-v1",
      }),
    )
    .digest("hex")
    .toUpperCase();
}

/** True when an unfinished job holds the picture this request would render again. */
export function checkpointHoldsSamePicture(
  project: ProjectManifest,
  request: ConcatRenderRequest,
  checkpoint: Pick<RenderCheckpointRecord, "pictureBaseSignature" | "projectUpdatedAt" | "request">,
): boolean {
  const current = pictureBaseRenderSignature(project, request);
  if (checkpoint.pictureBaseSignature) {
    if (checkpoint.pictureBaseSignature === current) return true;
    const { runtimePolicy, maximumRenderRamGiB, maximumRenderTempGiB } = checkpoint.request;
    const legacyRequest = { ...request, runtimePolicy, maximumRenderRamGiB, maximumRenderTempGiB };
    if (checkpoint.pictureBaseSignature === legacyPictureBaseRenderSignature(project, legacyRequest)) return true;
  }
  // v0.79/v0.80 included TEMP paths in the picture hash. The same project revision with the same canonical
  // picture request (excluding storage settings and machine limits) is still the same picture.
  return (
    checkpoint.projectUpdatedAt === project.updatedAt &&
    pictureBaseRenderSignature(project, checkpoint.request) === current
  );
}

/** A cancelled job may already have published a playable partial at its path; never aim the resume at that file. */
function freeResumeOutputPath(outputPath: string): string {
  const { dir, name, ext } = path.parse(outputPath);
  for (let index = 1; ; index += 1) {
    const candidate = path.join(dir, `${name}-續轉${index === 1 ? "" : index}${ext}`);
    if (!existsSync(candidate)) return candidate;
  }
}

export function finalInsertionAudioSignature(
  pictureSignature: string,
  plan: InsertionAudioPlan,
  request: ConcatRenderRequest,
  postBgmTracks: readonly BgmRenderInput[] = [],
  photoSound?: PhotoSoundFile,
): string {
  return createHash("sha256")
    .update(
      canonicalSerialize({
        pictureSignature,
        plan,
        postBgmTracks,
        audioProcessing: sanitizeAudioProcessingOptions(request.audioProcessing),
        audioProtection: validateAudioProtectionOptions(request.audioProtection),
        postVersion: "canonical-track-gates-post-v2",
        ...photoSoundKey(plan, photoSound),
      }),
    )
    .digest("hex")
    .toUpperCase();
}

function waitWithAbort(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("轉檔已取消。", "AbortError"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new DOMException("轉檔已取消。", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function memoryFailureMessage(error: unknown, completedSegments: number): Error {
  const raw = error instanceof Error ? error.message : String(error);
  if (!/cannot allocate memory|error code:\s*-12|return code\s*-12/i.test(raw))
    return error instanceof Error ? error : new Error(raw);
  return new Error(
    [
      "轉檔因記憶體配置失敗而中止。這不是單憑 C 槽剩餘空間即可判斷的錯誤。",
      "可能原因：Windows RAM＋Pagefile 的 Commit 額度不足、同時解碼／濾鏡處理過多高解析影格，或 FFmpeg filter graph buffer 過大。",
      "建議：關閉瀏覽器或其他大型 App、確認 Windows 虛擬記憶體已啟用、改用低記憶體模式，或以更小分段重試。",
      completedSegments > 0
        ? `已保留並驗證 ${completedSegments} 個完成片段；下次可從 checkpoint 繼續，不必全部重轉。`
        : "這次尚無可重用的完成片段；App 仍保留診斷紀錄供下次調整策略。",
      `FFmpeg 摘要：${raw}`,
    ].join("\n"),
  );
}

function runtimePolicyFor(request: ConcatRenderRequest, visualInputCount: number): RenderRuntimePolicy {
  const fallbackLimit = request.lowMemorySegmented === true ? LOW_MEMORY_MAX_FILTER_INPUTS : 16;
  const policy = request.runtimePolicy;
  return {
    mode: request.lowMemorySegmented === true ? "LOW_MEMORY" : request.highSpeedMode === true ? "HIGH_SPEED" : "NORMAL",
    resourceProfile: resourceProfileFromLegacy(request),
    maxVisualInputsPerStage: Math.max(
      3,
      Math.min(16, Math.floor(policy?.maxVisualInputsPerStage ?? Math.min(fallbackLimit, visualInputCount))),
    ),
    initialParallelJobs: Math.max(1, Math.min(4, Math.floor(policy?.initialParallelJobs ?? 1))),
    maximumParallelJobs: Math.max(1, Math.min(4, Math.floor(policy?.maximumParallelJobs ?? 1))),
    filterComplexThreads: Math.max(
      1,
      Math.min(4, Math.floor(policy?.filterComplexThreads ?? (request.lowMemorySegmented ? 2 : 4))),
    ),
    encoderThreads: Math.max(
      1,
      Math.min(8, Math.floor(policy?.encoderThreads ?? (request.lowMemorySegmented ? 2 : 4))),
    ),
    systemSafetyReserveBytes: Math.max(4 * 1024 ** 3, policy?.systemSafetyReserveBytes ?? 4 * 1024 ** 3),
    renderRamBudgetBytes: Math.max(1024 ** 3, policy?.renderRamBudgetBytes ?? 4 * 1024 ** 3),
    pauseNewStageBelowAvailableBytes: Math.max(1024 ** 3, policy?.pauseNewStageBelowAvailableBytes ?? 2 * 1024 ** 3),
    ...(policy?.estimatedRamPerJobBytes ? { estimatedRamPerJobBytes: policy.estimatedRamPerJobBytes } : {}),
    ...(policy?.estimatedWorkingBytesPerJob ? { estimatedWorkingBytesPerJob: policy.estimatedWorkingBytesPerJob } : {}),
    ...(policy?.minimumCommitHeadroomBytes ? { minimumCommitHeadroomBytes: policy.minimumCommitHeadroomBytes } : {}),
    ...(policy?.minimumOutputFreeBytes ? { minimumOutputFreeBytes: policy.minimumOutputFreeBytes } : {}),
    ...(policy?.maximumRenderTempBytes ? { maximumRenderTempBytes: policy.maximumRenderTempBytes } : {}),
  };
}

export class ConcatRenderService {
  private readonly checkpoints: RenderCheckpointStore;

  private get photoSoundPath(): string | undefined {
    return this.photoSound?.path;
  }

  constructor(
    private readonly store: ProjectStore,
    private readonly sources: SourceService,
    private readonly ffmpegExecutable = process.env.FFMPEG_PATH || "ffmpeg",
    private readonly ffmpegRunner: FfmpegProgressRunner = runFfmpegWithProgress,
    private readonly photoSound?: PhotoSoundSource,
    private readonly subtitleTranslation?: SubtitleTranslationService,
    private readonly subtitleCacheRoot?: string,
    private readonly silenceDetector: SilenceDetector = new ClipSilenceDetector(ffmpegExecutable),
    checkpointStore?: RenderCheckpointStore,
    private readonly hardwareService?: RenderHardwareService,
    private readonly renderCommands?: RenderCommandState,
    private readonly voiceSeparation?: Pick<VoiceSeparation, "assertReady" | "reduce">,
  ) {
    this.checkpoints = checkpointStore ?? new RenderCheckpointStore(store.getRenderStateRoot());
  }

  /** The colour space each video names. */
  private async colorSpaces(assets: SourceAsset[], signal?: AbortSignal): Promise<Map<string, string | undefined>> {
    const found = new Map<string, string | undefined>();
    const waiting = assets.filter((asset) => asset.kind === "VIDEO");
    const worker = async () => {
      for (let asset = waiting.shift(); asset; asset = waiting.shift()) {
        signal?.throwIfAborted();
        // A file that cannot be read here fails later, with its own message.
        found.set(asset.id, await readColorSpace(asset.sourcePath, signal).catch(() => undefined));
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return found;
  }

  /** Makes the files with AI-lowered voices for these clips. The caller deletes `files` once the sound is rendered. */
  private async withReducedVoices(
    inputs: ConcatInput[],
    audioProtection: AudioProtectionOptions,
    filePrefix: string,
    signal: AbortSignal | undefined,
    onProgress: (label: string) => void,
  ): Promise<{ inputs: ConcatInput[]; files: string[] }> {
    const files: string[] = [];
    if (!usesAiVoice(audioProtection)) return { inputs, files };
    if (!this.voiceSeparation) throw new Error("這個版本不支援 AI 降低人聲，請改用一般壓低方式。");
    const total = inputs.filter((input) => input.hasAudio && !input.isImage).length;
    const next: ConcatInput[] = [];
    try {
      for (const input of inputs) {
        if (!input.hasAudio || input.isImage) {
          next.push(input);
          continue;
        }
        const label = `AI 正在降低人聲 ${files.length + 1}/${total}`;
        onProgress(label);
        const reducedVoicePath = `${filePrefix}.voice-${files.length + 1}.wv`;
        files.push(reducedVoicePath);
        await this.voiceSeparation.reduce(
          { sourcePath: input.sourcePath, startMs: input.startMs ?? 0, durationMs: input.durationMs },
          audioProtection.maxDuckingDb,
          reducedVoicePath,
          signal,
          (share) => onProgress(`${label}（${Math.round(share * 100)}%）`),
        );
        next.push({ ...input, reducedVoicePath });
      }
    } catch (error) {
      await Promise.all(files.map((file) => rm(file, { force: true })));
      throw error;
    }
    return { inputs: next, files };
  }

  getResumeOffer() {
    return this.checkpoints.offer(this.store.getProject().id);
  }

  async analyzeResumeCompatibility(
    checkpointId: string,
    configuredLocations: readonly RenderTempLocationConfig[] = [],
  ): Promise<ResumeCompatibilityReport> {
    const project = this.store.getProject();
    let checkpoint = await this.checkpoints.load(project.id);
    if (
      !checkpoint ||
      (checkpoint.checkpointId !== checkpointId && checkpoint.recoveryMigration?.sourceCheckpointId !== checkpointId)
    )
      throw new Error("找不到可分析的 Resume checkpoint。");
    const hasMissingCompletedArtifact = (
      await Promise.all(
        checkpoint.segments.map(async (segment) => {
          if (segment.status !== "COMPLETED") return false;
          const item = await stat(segment.outputPath).catch(() => undefined);
          return !item?.isFile() || Boolean(segment.sizeBytes && item.size !== segment.sizeBytes);
        }),
      )
    ).some(Boolean);
    if (hasMissingCompletedArtifact) {
      const roots = [...configuredLocations, ...(checkpoint.tempLocations ?? [])]
        .filter((item) => item.enabled !== false)
        .map((item) => item.path);
      if (roots.length) {
        const preview = await this.checkpoints.discoverAndRemapCompletedArtifacts(
          project.id,
          checkpoint.checkpointId,
          roots,
          true,
          false,
        );
        for (const segment of checkpoint.segments) {
          const relocated = preview.remappedPaths?.[segment.id];
          if (relocated) segment.outputPath = relocated;
        }
      }
    }
    const currentPictureSignature = pictureBaseRenderSignature(project, checkpoint.request);
    const validity = await Promise.all(
      checkpoint.segments.map(
        async (segment) => segment.status === "COMPLETED" && (await this.checkpoints.validateSegment(segment)),
      ),
    );
    const protection = validateAudioProtectionOptions(checkpoint.request.audioProtection);
    const outdatedSound = checkpoint.segments.some(
      (segment) => segment.status === "COMPLETED" && hasOutdatedSound(segment, protection),
    );
    const reusable = checkpoint.segments.filter(
      (segment, index) => validity[index] && !hasOutdatedSound(segment, protection),
    );
    const referencedAssets = [...new Set(checkpoint.request.orderedAssetIds)].map((id) =>
      project.sources.find((asset) => asset.id === id),
    );
    const sourceContinuity =
      referencedAssets.every(Boolean) &&
      (
        await Promise.all(
          referencedAssets.map(async (asset) => {
            if (!asset) return false;
            const observed = await stat(asset.sourcePath).catch(() => undefined);
            return (
              Boolean(observed?.isFile()) &&
              observed!.size === asset.sizeBytes &&
              observed!.mtime.toISOString() === asset.fileModifiedAt &&
              (!asset.sourceFileVersion || sameFileVersion(asset.sourceFileVersion, fileVersion(observed!))) &&
              sourceVersionPrecedesCheckpoint(fileVersion(observed!), checkpoint.createdAt) &&
              Date.parse(asset.fileModifiedAt) <= Date.parse(checkpoint.createdAt)
            );
          }),
        )
      ).every(Boolean);
    const pictureProvenSame =
      sourceContinuity &&
      Boolean(checkpoint.pictureBaseSignature) &&
      checkpointHoldsSamePicture(project, checkpoint.request, { ...checkpoint, projectUpdatedAt: "" });
    const maximumInputs = checkpoint.request.runtimePolicy?.maxVisualInputsPerStage ?? 10;
    const expectedLegacyIds = legacyLevelOneIdsForProject(project, checkpoint.request, maximumInputs);
    const completedLevelOne = checkpoint.segments
      .filter((segment) => segment.level === 1 && segment.status === "COMPLETED")
      .sort((left, right) => left.index - right.index);
    const legacyIdsMatch =
      Boolean(expectedLegacyIds?.length) &&
      expectedLegacyIds!.length === completedLevelOne.length &&
      completedLevelOne.every((segment, index) => segment.id === expectedLegacyIds![index]);
    const semanticallyValidatedLegacySegments =
      !pictureProvenSame &&
      sourceContinuity &&
      legacyIdsMatch &&
      completedLevelOne.length > 0 &&
      completedLevelOne.every((segment) => reusable.includes(segment));
    const unknownReason =
      "Legacy checkpoint does not contain an old canonical Project snapshot; content change cannot be inferred from a whole-project hash.";
    const renderDomain = (label: string) => ({
      status: pictureProvenSame ? ("SAME" as const) : ("UNKNOWN" as const),
      oldValue: checkpoint.pictureBaseSignature,
      newValue: currentPictureSignature,
      renderAffecting: true,
      reason: pictureProvenSame ? `${label} canonical picture fingerprint matches.` : unknownReason,
    });
    return {
      checkpointId: checkpoint.checkpointId,
      // Physical validity alone does not prove semantic ownership of a
      // timeline range. The render path additionally requires deterministic
      // segment keys before it reuses any of these files.
      decision: pictureProvenSame
        ? "FULL_RESUME"
        : semanticallyValidatedLegacySegments
          ? "VALIDATED_SEGMENT_REUSE"
          : "NEEDS_ANALYSIS",
      video: renderDomain("Video"),
      timeline: renderDomain("Timeline"),
      baseAudio: outdatedSound
        ? {
            ...renderDomain("Base audio"),
            status: "CHANGED" as const,
            reason: "Clip sound changed; files that hold picture and sound together are rendered again.",
          }
        : renderDomain("Base audio"),
      storage: {
        status: "IGNORED",
        oldValue: checkpoint.request.renderTemporaryFolder ?? path.dirname(checkpoint.workRoot),
        newValue:
          checkpoint.request.tempLocations?.map((item) => item.path).join(" | ") ??
          checkpoint.request.renderTemporaryFolder,
        renderAffecting: false,
        reason: "Artifact storage location is excluded from render identity.",
      },
      uploadSettings: {
        status: "IGNORED",
        renderAffecting: false,
        reason: "YouTube/upload/UI settings are not render identity.",
      },
      appVersion: {
        status: "IGNORED",
        oldValue: checkpoint.checkpointProducer ?? "legacy",
        newValue: "v0.82",
        renderAffecting: false,
        reason: "App version requires migration, not re-rendering.",
      },
      reusableSegmentCount: pictureProvenSame
        ? reusable.length
        : semanticallyValidatedLegacySegments
          ? completedLevelOne.length
          : 0,
      invalidSegmentCount: checkpoint.segments.length - reusable.length,
      reusableDurationMs: (pictureProvenSame
        ? reusable
        : semanticallyValidatedLegacySegments
          ? completedLevelOne
          : []
      ).reduce((sum, segment) => sum + segment.durationMs, 0),
      partialRecovery: checkpoint.recoverablePartial ? "UNKNOWN" : "NOT_FOUND",
      migrationRequired: checkpoint.checkpointProducer !== "v0.82",
      sourceCheckpointPreserved:
        checkpoint.checkpointProducer !== "v0.82" || Boolean(checkpoint.recoveryMigration?.sourcePreserved),
    };
  }

  discardResume(checkpointId: string) {
    return this.checkpoints.discard(this.store.getProject().id, checkpointId);
  }

  remapResumeSegments(checkpointId: string, fromRoot: string, toRoot: string) {
    return this.checkpoints.remapCompletedSegments(this.store.getProject().id, checkpointId, fromRoot, toRoot);
  }

  async scanAndRemapManuallyMovedArtifacts(
    checkpointId: string,
    configuredLocations: readonly RenderTempLocationConfig[],
  ) {
    const project = this.store.getProject();
    const checkpoint = await this.checkpoints.load(project.id);
    if (!checkpoint) throw new Error("找不到可重新掃描的 Resume checkpoint。");
    const writable =
      checkpoint.checkpointProducer === "v0.82"
        ? checkpoint
        : await this.checkpoints.importResumeRecoveryCopy(project.id, checkpointId);
    if (!writable) throw new Error("無法建立安全的 checkpoint migration copy。");
    await this.checkpoints.appendDiagnostic(writable, { event: "[RESUME] VERIFYING_MOVED_ARTIFACTS" });
    return this.checkpoints.discoverAndRemapCompletedArtifacts(
      project.id,
      writable.checkpointId,
      [...configuredLocations, ...(writable.tempLocations ?? [])]
        .filter((item) => item.enabled !== false)
        .map((item) => item.path),
    );
  }

  async analyzeResumeStorage(
    checkpointId: string,
    configuredLocations: readonly RenderTempLocationConfig[],
  ): Promise<ResumeStorageAnalysis> {
    const project = this.store.getProject();
    const checkpoint = await this.checkpoints.load(project.id);
    if (
      !checkpoint ||
      (checkpoint.checkpointId !== checkpointId && checkpoint.recoveryMigration?.sourceCheckpointId !== checkpointId)
    )
      throw new Error("找不到可分析空間的 Resume checkpoint。");
    const locations = configuredLocations.length ? configuredLocations : (checkpoint.tempLocations ?? []);
    const statuses = await probeRenderTempLocations(locations);
    const completed = checkpoint.segments.filter((segment) => segment.status === "COMPLETED");
    const ownedRoots = (checkpoint.ownedWorkRoots ?? [checkpoint.workRoot]).map((root) => path.resolve(root));
    const items: TemporaryArtifactInventoryItem[] = completed.map((segment) => {
      const resolved = path.resolve(segment.outputPath);
      const appOwned = ownedRoots.some((root) => resolved.startsWith(root + path.sep));
      const safelyRelocatable = Boolean(segment.sha256);
      return {
        artifactId: segment.id,
        projectId: checkpoint.projectId,
        resumeId: checkpoint.checkpointId,
        artifactType: "COMPLETED_SEGMENT" as const,
        fileName: path.basename(resolved),
        path: resolved,
        drive: volumeRoot(resolved),
        sizeBytes: Math.max(0, segment.sizeBytes ?? 0),
        createdAt: segment.completedAt,
        modifiedAt: segment.completedAt,
        status: "RESUME_REQUIRED" as const,
        referencedByCurrentCheckpoint: true,
        safeToDelete: false,
        safeToMove: safelyRelocatable,
        reason: appOwned
          ? "目前 Resume 需要；僅可在明確同意後用 copy-verify-checkpoint-delete 搬移。"
          : safelyRelocatable
            ? "目前 Resume 與舊 checkpoint 共用；搬移會保存內容指紋 relocation registry，使舊 checkpoint 仍可驗證新位置。"
            : "目前 Resume 與舊 checkpoint 共用且缺少內容指紋；不得刪除或搬移來源。",
        contentFingerprint: segment.sha256,
      };
    });
    if (checkpoint.recoverablePartial)
      items.push({
        artifactId: `partial:${checkpoint.checkpointId}`,
        projectId: checkpoint.projectId,
        resumeId: checkpoint.checkpointId,
        artifactType: "PARTIAL",
        fileName: path.basename(checkpoint.recoverablePartial.path),
        path: checkpoint.recoverablePartial.path,
        drive: volumeRoot(checkpoint.recoverablePartial.path),
        sizeBytes: checkpoint.recoverablePartial.sizeBytes,
        createdAt: checkpoint.recoverablePartial.recordedAt,
        modifiedAt: checkpoint.recoverablePartial.recordedAt,
        status: "RECOVERABLE_PARTIAL",
        referencedByCurrentCheckpoint: true,
        safeToDelete: false,
        safeToMove: false,
        reason: "Partial 尚可能恢復，未完成內容驗證前一律保留。",
        contentFingerprint: undefined,
      });
    const knownInventory: TemporaryArtifactInventory = {
      capturedAt: new Date().toISOString(),
      roots: [...new Set(locations.map((location) => path.resolve(location.path)))],
      items,
      totalBytes: items.reduce((sum, item) => sum + item.sizeBytes, 0),
      immediatelyReclaimableBytes: items
        .filter((item) => item.safeToDelete)
        .reduce((sum, item) => sum + item.sizeBytes, 0),
      movableBytes: items.filter((item) => item.safeToMove).reduce((sum, item) => sum + item.sizeBytes, 0),
    };
    const inventory = await scanRegisteredTemporaryArtifacts(
      locations.map((location) => location.path),
      knownInventory,
      project.sources.map((asset) => asset.sourcePath),
    );
    const expectedDurationMs =
      checkpoint.request.estimatedDurationMs ?? completed.reduce((sum, segment) => sum + segment.durationMs, 0);
    const externalBytes = checkpoint.recoveryMigration?.validatedExternalSegmentBytes ?? 0;
    const externalDurationMs = checkpoint.recoveryMigration?.validatedExternalSegmentDurationMs ?? 0;
    const legacyPeakBytes = Math.max(
      checkpoint.request.estimatedPeakDiskBytes ?? 0,
      checkpoint.request.estimatedFinalOutputBytes ?? 0,
    );
    const recovery = checkpoint.recoveryMigration
      ? estimateResumeAdditionalPeak({
          legacyPeakBytes,
          validatedExternalSegmentBytes: externalBytes,
          validatedExternalSegmentDurationMs: externalDurationMs,
          expectedDurationMs,
          estimatedFinalOutputBytes: checkpoint.request.estimatedFinalOutputBytes ?? 0,
        })
      : undefined;
    const remainingVideoBytes =
      checkpoint.audioMaster?.status === "COMPLETED" ? 0 : (recovery?.baseMasterBytes ?? legacyPeakBytes);
    const remainingAudioBytes = Math.ceil((Math.max(0, expectedDurationMs) / 1_000) * 192_000 + 512 * 1024 ** 2);
    const finalOutputBytes = recovery?.finalVideoBytes ?? checkpoint.request.estimatedFinalOutputBytes ?? 0;
    const partialBytes = checkpoint.recoverablePartial?.sizeBytes ?? 0;
    const peakAdditionalBytes =
      recovery?.peakAdditionalBytes ?? Math.max(remainingVideoBytes, finalOutputBytes + remainingAudioBytes);
    const primary = statuses.find((item) => item.role === "PRIMARY") ?? statuses[0];
    if (!primary) throw new Error("沒有可分析的 Render TEMP 位置。");
    const fallback = statuses.find((item) => item.role === "FALLBACK" && item.allowFallback !== false);
    const nextJobBytes = Math.max(1, remainingVideoBytes || finalOutputBytes);
    const moveCandidates = items
      .filter((item) => item.safeToMove && item.drive === primary.volume && fallback)
      .map((item) => ({
        artifactId: item.artifactId,
        sourcePath: item.path,
        destinationPath: artifactDestination(fallback!.path, checkpoint.workRoot, item.path),
        sizeBytes: item.sizeBytes,
        sourceLocationId: primary.id,
        destinationLocationId: fallback!.id,
        reason: item.reason,
      }));
    const plan = buildResumeStoragePlan({
      checkpointId: checkpoint.checkpointId,
      primary,
      fallback,
      peakAdditionalBytes,
      nextJobBytes,
      cleanupCandidates: inventory.items,
      moveCandidates,
    });
    const volumes = statuses.map((status) => {
      const volumeItems = items.filter((item) => item.drive === status.volume);
      return {
        locationId: status.id,
        path: status.path,
        volume: status.volume,
        role: status.role,
        freeBytes: status.freeBytes,
        capacityBytes: status.capacityBytes,
        softReserveBytes: status.reserveBytes ?? 0,
        hardSafetyLimitBytes: hardSafetyLimitBytes(status.path),
        tempUsageBytes: volumeItems.reduce((sum, item) => sum + item.sizeBytes, 0),
        activeBytes: 0,
        completedBytes: volumeItems
          .filter((item) => item.artifactType === "COMPLETED_SEGMENT")
          .reduce((sum, item) => sum + item.sizeBytes, 0),
        movableBytes: volumeItems.filter((item) => item.safeToMove).reduce((sum, item) => sum + item.sizeBytes, 0),
        schedulableBytes: status.schedulableBytes,
        writable: status.unavailableReason !== "UNWRITABLE",
        osSafetyHealthy:
          status.unavailableReason !== "UNWRITABLE" && status.freeBytes > hardSafetyLimitBytes(status.path),
      };
    });
    return {
      capturedAt: new Date().toISOString(),
      checkpointId: checkpoint.checkpointId,
      currentStage: checkpoint.diskState?.status,
      currentOutputPath: checkpoint.diskState?.failedPath,
      volumes,
      estimate: {
        remainingVideoBytes,
        remainingAudioBytes,
        intermediatePeakBytes: remainingVideoBytes,
        finalOutputBytes,
        partialBytes,
        peakConcurrentTempBytes: peakAdditionalBytes,
        softReserveBytes: primary.reserveBytes ?? 0,
        peakAdditionalBytes,
      },
      inventory,
      plan,
      canResumeWithoutCleanup: plan.action === "RESUME" || plan.action === "REDIRECT_FUTURE_JOBS",
      completedSegmentCount: completed.length,
      completedSegmentBytes: completed.reduce((sum, segment) => sum + Math.max(0, segment.sizeBytes ?? 0), 0),
      resumeFromSegmentIndex: checkpoint.segments.findIndex((segment) => segment.status !== "COMPLETED"),
      failureKind:
        checkpoint.diskState?.status === "FAILED_ENOSPC"
          ? "FFMPEG_ENOSPC_-28"
          : checkpoint.concatStatus === "PAUSED_DISK_SPACE"
            ? "APP_PREEMPTIVE_DISK_PAUSE"
            : undefined,
      failedPath: checkpoint.diskState?.failedPath,
      recoveryState:
        plan.action === "RESUME" || plan.action === "REDIRECT_FUTURE_JOBS"
          ? "READY_TO_RESUME"
          : plan.action === "PROPOSE_MOVE"
            ? "MOVE_REQUIRED"
            : "WAITING_FOR_USER_MOVE",
    };
  }

  async executeResumeStoragePlan(
    checkpointId: string,
    planId: string,
    artifactIds: readonly string[],
    configuredLocations: readonly RenderTempLocationConfig[],
  ): Promise<ResumeStorageExecutionResult> {
    const before = await this.analyzeResumeStorage(checkpointId, configuredLocations);
    if (before.plan.planId !== planId) throw new Error("空間方案已過期，請重新分析後再確認。");
    if (before.plan.action !== "PROPOSE_MOVE" || !before.plan.requiresUserConfirmation)
      throw new Error("目前方案沒有可執行的 Artifact 搬移。");
    const allowed = new Set(before.plan.moveItems.map((item) => item.artifactId));
    if (!artifactIds.length || artifactIds.some((id) => !allowed.has(id)))
      throw new Error("搬移清單不符合最新分析方案。");
    const destination = configuredLocations.find((item) => item.id === before.plan.targetLocationId);
    if (!destination) throw new Error("搬移目的 TEMP 已不存在。");
    const projectId = this.store.getProject().id;
    const sourceCheckpoint = await this.checkpoints.load(projectId);
    const writableCheckpoint =
      sourceCheckpoint?.checkpointProducer === "v0.82"
        ? sourceCheckpoint
        : await this.checkpoints.importResumeRecoveryCopy(projectId, checkpointId);
    if (!writableCheckpoint) throw new Error("無法建立安全的 checkpoint migration copy。");
    await this.checkpoints.authorizeRecoveryTempLocation(projectId, writableCheckpoint.checkpointId, destination);
    const result = await this.checkpoints.migrateCompletedArtifacts(
      projectId,
      writableCheckpoint.checkpointId,
      artifactIds,
      destination.path,
    );
    return {
      checkpointId: writableCheckpoint.checkpointId,
      ...result,
      analysis: await this.analyzeResumeStorage(writableCheckpoint.checkpointId, configuredLocations),
    };
  }

  discardReusableVideoMaster() {
    return this.checkpoints.discardVideoBaseMaster(this.store.getProject().id);
  }

  async resume(
    checkpointId: string,
    signal: AbortSignal | undefined,
    onProgress: (progress: ConcatRenderProgress) => void,
    tempLocations?: ConcatRenderRequest["tempLocations"],
    tempLocationSelection?: ConcatRenderRequest["tempLocationSelection"],
  ): Promise<ConcatRenderResult> {
    const project = this.store.getProject();
    let checkpoint = await this.checkpoints.load(project.id);
    if (
      checkpoint &&
      (checkpoint.checkpointId === checkpointId || checkpoint.recoveryMigration?.sourceCheckpointId === checkpointId) &&
      checkpoint.checkpointProducer !== "v0.82"
    ) {
      checkpoint = await this.checkpoints.importResumeRecoveryCopy(project.id, checkpointId);
    }
    if (
      !checkpoint ||
      (checkpoint.checkpointId !== checkpointId && checkpoint.recoveryMigration?.sourceCheckpointId !== checkpointId)
    )
      throw new Error("找不到可續轉的工作，可能已完成或被捨棄。");
    const roots = [...(tempLocations ?? []), ...(checkpoint.tempLocations ?? [])]
      .filter((item) => item.enabled !== false)
      .map((item) => item.path);
    const hasMissingCompletedArtifact = (
      await Promise.all(
        checkpoint.segments.map(async (segment) => {
          if (segment.status !== "COMPLETED") return false;
          const item = await stat(segment.outputPath).catch(() => undefined);
          return !item?.isFile() || Boolean(segment.sizeBytes && item.size !== segment.sizeBytes);
        }),
      )
    ).some(Boolean);
    if (hasMissingCompletedArtifact && roots.length) {
      await this.checkpoints.appendDiagnostic(checkpoint, { event: "[RESUME] SEARCHING_RELOCATED_ARTIFACTS", roots });
      const recovery = await this.checkpoints.discoverAndRemapCompletedArtifacts(
        project.id,
        checkpoint.checkpointId,
        roots,
        true,
      );
      if (recovery.missingArtifactIds.length || recovery.invalidCandidates.length)
        throw new Error(`Resume Artifact 復原未完成：仍缺少 ${recovery.missingArtifactIds.length} 個片段。`);
      checkpoint = await this.checkpoints.load(project.id);
      if (!checkpoint) throw new Error("重新 Mapping 後無法讀回 Resume checkpoint。");
    }
    return this.render(
      {
        ...structuredClone(checkpoint.request),
        outputToken: "resume-checkpoint",
        resumeCheckpointId: checkpoint.checkpointId,
        resourceWarningAcknowledged: true,
        ...(tempLocations?.length ? { tempLocations: structuredClone(tempLocations) } : {}),
        ...(tempLocationSelection ? { tempLocationSelection } : {}),
      },
      checkpoint.outputPath,
      signal,
      onProgress,
      { allowOverwrite: checkpoint.allowOverwrite === true },
    );
  }

  /** Waits until RAM, commit and disk allow another FFmpeg job, then decides how many may run at once. */
  private async waitForRenderResources(
    checkpoint: RenderCheckpointRecord,
    runtimePolicy: RenderRuntimePolicy,
    state: AdaptiveConcurrencyState,
    activeFfmpegPids: ReadonlySet<number>,
    signal: AbortSignal | undefined,
    onWaiting: (reason: string, resources: SystemResourceSnapshot) => void,
  ) {
    const capture = () =>
      captureSystemResources(checkpoint.outputPath, {
        ffmpegPids: [...activeFfmpegPids],
        currentJobs: activeFfmpegPids.size,
        workingPaths: [checkpoint.workRoot],
        tempPath: checkpoint.workRoot,
      });
    let resources = await capture();
    while (resources.availableRamBytes < runtimePolicy.pauseNewStageBelowAvailableBytes) {
      checkpoint.latestResources = resources;
      await this.checkpoints.appendDiagnostic(checkpoint, { event: "WAITING_FOR_MEMORY", resources });
      onWaiting("可用 RAM 接近安全門檻，暫停送入新工作", resources);
      await waitWithAbort(5_000, signal);
      resources = await capture();
    }
    let gate = decideAdaptiveConcurrency(runtimePolicy, state, resources);
    while (gate.pauseNewJobs) {
      checkpoint.latestResources = resources;
      await this.checkpoints.appendDiagnostic(checkpoint, {
        event: "ADAPTIVE_PAUSED",
        decision: gate.reason,
        resources,
      });
      onWaiting(gate.reason, resources);
      await waitWithAbort(5_000, signal);
      resources = await capture();
      gate = decideAdaptiveConcurrency(runtimePolicy, state, resources);
    }
    return { resources, gate };
  }

  /**
   * The picture/source-audio master as single-generation segments. Source audio
   * for the whole timeline is mixed once; the picture segments go straight to
   * the final codec and are joined by stream copy, so no frame is encoded twice.
   *
   * Every finished segment is recorded in the checkpoint: an interrupted job
   * continues with the missing ones. On cancel the contiguous finished prefix
   * also becomes a playable partial master.
   */
  private async renderSinglePassBaseMaster(job: {
    inputs: ConcatInput[];
    transitionSeconds: TransitionDurationSec;
    resolution: PreviewResolution;
    portrait: boolean;
    videoCodec: RenderVideoCodec;
    sourceAudioVolumePercent: number;
    audioProtection: AudioProtectionOptions;
    overlays: string[];
    /** Identifies what `overlays` draws; the filter text itself holds paths that change on every run. */
    overlayKey: string;
    outputPath: string;
    expectedDurationMs: number;
    runtimePolicy: RenderRuntimePolicy;
    checkpoint: RenderCheckpointRecord;
    assertDiskBoundary: (stage: string, label: string) => Promise<unknown>;
    captureDiskSnapshot: (stage: string) => Promise<RenderDiskRuntimeSnapshot>;
    signal?: AbortSignal;
    emitProgress: (progress: ConcatRenderProgress) => void;
    activeFfmpegPids: Set<number>;
    onFfmpegStarted: () => void;
  }): Promise<{ cancelled: boolean; segmentCount: number; resumedSegmentCount: number }> {
    const { checkpoint, runtimePolicy } = job;
    const plan = planSegmentedRender(job.inputs, job.transitionSeconds, runtimePolicy.maxVisualInputsPerStage);
    const segmentCount = plan.segments.length;
    const stem = job.outputPath.replace(/\.base\.partial\.mkv$/, "");
    const segmentRoot = path.dirname(job.outputPath);
    const workFiles: string[] = [];
    const frameMs = OUTPUT_FRAME_SECONDS * 1000;
    const renderedMs = new Array<number>(segmentCount).fill(0);
    const sourceContinuity = job.inputs.every(
      (input) =>
        !input.observedSourceVersion ||
        sourceVersionPrecedesCheckpoint(input.observedSourceVersion, checkpoint.createdAt),
    );
    const controller = new AbortController();
    const forwardAbort = () => controller.abort(job.signal?.reason);
    job.signal?.addEventListener("abort", forwardAbort, { once: true });
    if (job.signal?.aborted) forwardAbort();
    let diskPause: DiskSpacePauseError | undefined;
    let peakResources: SystemResourceSnapshot | undefined;
    let lastDiskSnapshotAt = Date.now();
    checkpoint.totalSegmentCount = segmentCount + 1;
    await this.checkpoints.appendDiagnostic(checkpoint, {
      event: "SINGLE_PASS_PLAN",
      segmentCount,
      cuts: plan.segments.map((segment) => segment.startFrame),
      clipsPerSegment: plan.segments.map((segment) => segment.lastClip - segment.firstClip + 1),
    });
    const timelineProgress = () => {
      const outTimeMs = Math.min(
        job.expectedDurationMs,
        renderedMs.reduce((sum, value) => sum + value, 0),
      );
      return {
        percent: Math.min(95, (outTimeMs / job.expectedDurationMs) * 95),
        outTimeMs,
        expectedDurationMs: job.expectedDurationMs,
        segmentCount,
      };
    };
    const watchResources = async (snapshot: SystemResourceSnapshot) => {
      checkpoint.latestResources = snapshot;
      peakResources = peakSystemResources(peakResources, snapshot);
      await this.checkpoints.appendDiagnostic(checkpoint, {
        event: "RUNTIME_RESOURCE",
        stage: "SINGLE_PASS",
        resources: snapshot,
      });
      if (Date.now() - lastDiskSnapshotAt < 30_000) return;
      lastDiskSnapshotAt = Date.now();
      const disk = await job.captureDiskSnapshot("SEGMENT_RUNNING");
      snapshot.diskUsage = disk;
      if (disk.pressureLevel === "EMERGENCY")
        diskPause = new DiskSpacePauseError(
          `磁碟空間接近安全下限；目前分段完成後將安全暫停。請至少再釋放 ${(disk.requiredAdditionalBytes / 1024 ** 3).toFixed(1)} GB。`,
          disk,
        );
    };
    const run = async (
      stage: string,
      label: string,
      args: string[],
      outputPath: string,
      expectedMs: number,
      signal: AbortSignal | undefined,
      onProgress: (outTimeMs: number) => void,
      filterGraph?: { path: string; content: string },
      decoder = "CPU software decode",
      segmentIndex?: number,
    ) => {
      if (filterGraph) {
        workFiles.push(filterGraph.path);
        await rm(filterGraph.path, { force: true });
        await writeFile(filterGraph.path, filterGraph.content, { encoding: "utf8", flag: "wx" });
      }
      workFiles.push(outputPath);
      await this.checkpoints.appendDiagnostic(checkpoint, {
        event: "FFMPEG_COMMAND",
        stage,
        executable: this.ffmpegExecutable,
        args,
        outputPath,
      });
      return this.ffmpegRunner(
        this.ffmpegExecutable,
        args,
        expectedMs,
        signal,
        (progress) => {
          onProgress(progress.outTimeMs);
          job.emitProgress({
            ...progress,
            ...timelineProgress(),
            currentSegment: label,
            ...(segmentIndex ? { segmentIndex } : {}),
          });
        },
        {
          outputPath,
          currentSegment: label,
          workingPaths: [segmentRoot],
          onProcessStarted: (pid) => {
            job.onFfmpegStarted();
            job.activeFfmpegPids.add(pid);
          },
          onProcessFinished: (pid) => job.activeFfmpegPids.delete(pid),
          getActiveProcessIds: () => [...job.activeFfmpegPids],
          encoderName: encoderName(job.videoCodec),
          decoderName: decoder,
          onResourceSnapshot: watchResources,
        },
      );
    };
    const reusable = async (id: string) => {
      const segment = checkpoint.segments.find((item) => item.id === id);
      return sourceContinuity && segment?.status === "COMPLETED" && (await this.checkpoints.validateSegment(segment))
        ? segment
        : undefined;
    };
    /** Registers the segment before FFmpeg starts, so an interrupted run leaves a record of it. */
    const openSegment = async (id: string, fields: Omit<RenderCheckpointSegment, "id" | "level" | "status">) => {
      const segment: RenderCheckpointSegment = { id, level: SINGLE_PASS_SEGMENT_LEVEL, status: "PENDING", ...fields };
      const known = checkpoint.segments.findIndex((item) => item.id === id);
      if (known === -1) checkpoint.segments.push(segment);
      else checkpoint.segments[known] = segment;
      await this.checkpoints.save(checkpoint);
      return segment;
    };
    const commitSegment = async (segment: RenderCheckpointSegment, partialPath: string) => {
      await rm(segment.outputPath, { force: true });
      await finalizePartialOutput(partialPath, segment.outputPath);
      await this.checkpoints.completeSegment(checkpoint, segment);
    };
    const common = ["-hide_banner", "-loglevel", "error", "-y"];
    const filterThreads = ["-filter_complex_threads", String(runtimePolicy.filterComplexThreads)];
    let resumedSegmentCount = 0;
    try {
      const inputKeys = job.inputs.map((input) => input.checkpointKey);
      const audioPlanFor = (inputs: ConcatInput[]) =>
        buildConcatFilterGraph(
          inputs,
          job.transitionSeconds,
          job.resolution,
          [],
          job.sourceAudioVolumePercent,
          job.portrait,
          job.audioProtection,
          { streams: "AUDIO", skipFinalDynamics: true },
        );
      let audioPlan = audioPlanFor(job.inputs);
      const audioId = checkpointKey({
        singlePassVersion: SINGLE_PASS_PIPELINE_VERSION,
        kind: "AUDIO",
        inputs: inputKeys,
        transitionSeconds: job.transitionSeconds,
        sourceAudioVolumePercent: job.sourceAudioVolumePercent,
        audioProtection: job.audioProtection,
        ...soundKey(job.audioProtection),
      });
      const finishedAudio = await reusable(audioId);
      const audio =
        finishedAudio ??
        (await openSegment(audioId, {
          index: 0,
          outputPath: path.join(segmentRoot, `single-pass-audio-${audioId}.flac`),
          durationMs: audioPlan.expectedDurationMs,
          audioFormat: INTERMEDIATE_AUDIO_FORMAT,
          audioOnly: true,
        }));
      if (finishedAudio) resumedSegmentCount += 1;
      else {
        const audioPartial = `${stem}.single-pass-audio.partial.flac`;
        const audioScript = `${stem}.single-pass-audio.filtergraph.txt`;
        const reduced = await this.withReducedVoices(
          job.inputs,
          job.audioProtection,
          `${stem}.single-pass-audio`,
          controller.signal,
          (currentSegment) => job.emitProgress({ phase: "RENDERING", ...timelineProgress(), currentSegment }),
        );
        workFiles.push(...reduced.files);
        audioPlan = audioPlanFor(reduced.inputs);
        const audioResult = await run(
          "SINGLE_PASS_AUDIO",
          "整條時間軸原音（單次處理）",
          [
            ...common,
            ...buildAudioPassInputArguments(reduced.inputs, this.photoSoundPath),
            ...filterThreads,
            "-/filter_complex",
            audioScript,
            "-map",
            `[${audioPlan.audioOutputLabel}]`,
            "-c:a",
            "flac",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-progress",
            "pipe:1",
            "-nostats",
            audioPartial,
            ...reduced.inputs.flatMap((input, index) =>
              audioPassReadsSource(input) ? pictureReadArguments(input.sourcePath, index) : [],
            ),
          ],
          audioPartial,
          audioPlan.expectedDurationMs,
          controller.signal,
          () => undefined,
          { path: audioScript, content: audioPlan.filterGraph },
        );
        if (audioResult && audioResult.cancelled) throw new DOMException("串連預覽已取消。", "AbortError");
        await commitSegment(audio, audioPartial);
        await Promise.all(reduced.files.map((file) => rm(file, { force: true })));
      }

      const segmentIds = plan.segments.map((segment) =>
        checkpointKey({
          singlePassVersion: SINGLE_PASS_PIPELINE_VERSION,
          kind: "PICTURE",
          inputs: inputKeys.slice(segment.firstClip, segment.lastClip + 1),
          segment,
          clipStartFrame: plan.clipStartFrames[segment.lastClip],
          transitionSeconds: job.transitionSeconds,
          resolution: job.resolution,
          portrait: job.portrait,
          videoCodec: job.videoCodec,
          overlays: job.overlayKey,
          ...(segmentRenderInputs(job.inputs, plan, segment).some(pictureHidesItsStart)
            ? { pictureTimingVersion: 1 }
            : {}),
          colorVersion: 1,
        }),
      );
      const segmentPaths = new Array<string>(segmentCount);
      const status = new Array<"COMPLETED" | "PARTIAL" | undefined>(segmentCount);
      const segmentMs = (index: number) => (plan.segments[index].endFrame - plan.segments[index].startFrame) * frameMs;
      const pending: number[] = [];
      for (let index = 0; index < segmentCount; index += 1) {
        if (controller.signal.aborted) break;
        const segment = await reusable(segmentIds[index]);
        if (!segment) {
          pending.push(index);
          continue;
        }
        segmentPaths[index] = segment.outputPath;
        status[index] = "COMPLETED";
        renderedMs[index] = segmentMs(index);
        resumedSegmentCount += 1;
        job.emitProgress({
          phase: "RENDERING",
          ...timelineProgress(),
          currentSegment: `沿用已完成分段 ${index + 1}/${segmentCount}`,
          segmentIndex: index + 1,
        });
      }
      const decodeBackend = hardwareDecodeBackendFor(job.videoCodec);
      const renderSegment = async (index: number) => {
        const segment = plan.segments[index];
        const members = segmentRenderInputs(job.inputs, plan, segment);
        const expectedMs = segmentMs(index);
        const partialPath = `${stem}.single-pass-${index}.partial.mp4`;
        const script = `${stem}.single-pass-${index}.filtergraph.txt`;
        const record = await openSegment(segmentIds[index], {
          index: index + 1,
          outputPath: path.join(segmentRoot, `single-pass-${segmentIds[index]}.mp4`),
          durationMs: expectedMs,
          renderProfile: checkpoint.mode,
          codec: job.videoCodec,
          resolution: job.resolution,
          fps: "30000/1001",
          pixelFormat: "yuv420p",
        });
        const startedAt = Date.now();
        const encode = (decodeIndexes: ReadonlySet<number>) => {
          const graph = buildSegmentFilterGraph(
            members,
            segment,
            job.transitionSeconds,
            job.resolution,
            job.portrait,
            job.overlays,
            decodeIndexes,
          );
          return run(
            "SINGLE_PASS_SEGMENT",
            `分段 ${index + 1}／${segmentCount}（最終編碼）`,
            [
              ...common,
              ...buildInputArguments(members, undefined, [], [], decodeIndexes, decodeBackend),
              ...filterThreads,
              "-/filter_complex",
              script,
              "-map",
              `[${graph.videoOutputLabel}]`,
              "-an",
              ...buildVideoCodecArgs(job.videoCodec),
              "-threads",
              String(runtimePolicy.encoderThreads),
              "-pix_fmt",
              "yuv420p",
              "-fps_mode",
              "passthrough",
              "-video_track_timescale",
              "30000",
              "-map_metadata",
              "-1",
              "-metadata:s:v:0",
              "rotate=0",
              "-progress",
              "pipe:1",
              "-nostats",
              partialPath,
            ],
            partialPath,
            expectedMs,
            controller.signal,
            (outTimeMs) => {
              renderedMs[index] = Math.min(expectedMs, outTimeMs);
            },
            { path: script, content: graph.filterGraph },
            decoderName(decodeIndexes, decodeBackend),
            index + 1,
          );
        };
        try {
          const decodeIndexes = hardwareDecodeIndexes(members, Boolean(decodeBackend), job.portrait);
          let result: Awaited<ReturnType<typeof encode>>;
          try {
            result = await encode(decodeIndexes);
          } catch (error) {
            if (!decodeIndexes.size || controller.signal.aborted || !isHardwareDecodeFailure(error)) throw error;
            await this.checkpoints.appendDiagnostic(checkpoint, {
              event: "HARDWARE_DECODE_FALLBACK",
              segmentId: record.id,
              decoder: decodeBackend === "CUDA" ? "NVIDIA CUDA/NVDEC" : "Windows D3D11",
              fallback: "CPU software decode",
              error: error instanceof Error ? error.message : String(error),
            });
            renderedMs[index] = 0;
            result = await encode(new Set());
          }
          if (result && result.cancelled) {
            status[index] = "PARTIAL";
            segmentPaths[index] = partialPath;
          } else {
            await commitSegment(record, partialPath);
            status[index] = "COMPLETED";
            segmentPaths[index] = record.outputPath;
            renderedMs[index] = expectedMs;
          }
        } catch (error) {
          record.status = "FAILED";
          record.lastError = error instanceof Error ? error.message : String(error);
          await this.checkpoints.save(checkpoint).catch(() => undefined);
          throw error;
        }
        await this.checkpoints.appendDiagnostic(checkpoint, {
          event: "SINGLE_PASS_SEGMENT_FINISHED",
          segmentIndex: index,
          status: status[index],
          frames: Math.round(expectedMs / frameMs),
          elapsedMs: Date.now() - startedAt,
        });
      };

      let adaptiveState: AdaptiveConcurrencyState = {
        currentJobs: Math.max(1, Math.min(runtimePolicy.initialParallelJobs, runtimePolicy.maximumParallelJobs)),
      };
      let cursor = 0;
      try {
        while (cursor < pending.length && !controller.signal.aborted) {
          if (diskPause) throw diskPause;
          const label = `單次編碼分段 ${pending[cursor] + 1}/${segmentCount}`;
          await this.renderCommands?.waitAtSafeBoundary(
            controller.signal,
            `已完成 ${segmentCount - pending.length + cursor}/${segmentCount} 個分段，等待繼續。`,
          );
          await job.assertDiskBoundary("BEFORE_SEGMENT_WAVE", label);
          const { resources, gate } = await this.waitForRenderResources(
            checkpoint,
            runtimePolicy,
            adaptiveState,
            job.activeFfmpegPids,
            controller.signal,
            (reason, resourceUsage) =>
              job.emitProgress({
                phase: "WAITING_FOR_MEMORY",
                ...timelineProgress(),
                currentSegment: reason,
                segmentIndex: pending[cursor] + 1,
                resourceUsage,
              }),
          );
          adaptiveState = gate;
          let waveSize = Math.min(gate.currentJobs, pending.length - cursor);
          if (runtimePolicy.maximumRenderTempBytes) {
            waveSize = affordableWaveSize(
              pending
                .slice(cursor, cursor + waveSize)
                .map((index) =>
                  estimatedIntermediateBytes(
                    segmentMs(index),
                    job.resolution,
                    runtimePolicy.resourceProfile ?? "BALANCED",
                  ),
                ),
              runtimePolicy.maximumRenderTempBytes - (resources.renderWorkingBytes ?? 0),
            );
            if (waveSize < 1)
              throw new DiskSpacePauseError(
                "Render TEMP 已達到使用者設定上限；已完成的分段都保留。請提高 TEMP 上限或清理可重建工作檔後繼續。",
                await job.captureDiskSnapshot("TEMP_BUDGET_WAIT"),
              );
          }
          const wave = pending.slice(cursor, cursor + waveSize);
          const waveStartedAt = Date.now();
          peakResources = undefined;
          let failure: { reason: unknown } | undefined;
          await Promise.all(
            wave.map((index) =>
              renderSegment(index).catch((reason: unknown) => {
                // One failed segment stops its siblings; the finished ones are already recorded. Only the first error
                // is the cause: the siblings then fail because they were stopped.
                failure ??= { reason };
                controller.abort();
              }),
            ),
          );
          if (failure) throw (failure as { reason: unknown }).reason;
          cursor += waveSize;
          if (cursor >= pending.length || controller.signal.aborted) break;
          const elapsedMs = Math.max(1, Date.now() - waveStartedAt);
          const throughput = wave.reduce((sum, index) => sum + segmentMs(index), 0) / elapsedMs;
          const measured = peakResources as SystemResourceSnapshot | undefined;
          adaptiveState = decideAdaptiveConcurrency(
            runtimePolicy,
            adaptiveState,
            { ...(measured ?? resources), currentJobs: waveSize },
            throughput,
          );
        }
      } catch (error) {
        // A user cancel surfaces as an abort inside the wave; the finished prefix is still published below.
        if (!job.signal?.aborted) throw error;
      }

      const cancelled = Boolean(job.signal?.aborted);
      let usable = status.findIndex((item) => item !== "COMPLETED");
      if (usable === -1) usable = segmentCount;
      let usableMs = plan.segments.slice(0, usable).reduce((sum, _segment, index) => sum + segmentMs(index), 0);
      if (status[usable] === "PARTIAL") {
        // A segment stopped before its first frames may not be a readable file; the finished ones still are.
        const partialMs = (await new MediaProbe().probe(segmentPaths[usable]).catch(() => undefined))?.durationMs ?? 0;
        if (partialMs >= 300) {
          usable += 1;
          usableMs += partialMs;
        }
      }
      if (usable === 0) throw new DOMException("串連預覽已取消。", "AbortError");
      if (!cancelled) await job.assertDiskBoundary("BEFORE_BASE_MASTER_JOIN", "串接分段");
      const listPath = `${stem}.single-pass-list.txt`;
      workFiles.push(listPath);
      await writeFile(listPath, concatListFileContent(segmentPaths.slice(0, usable)), { encoding: "utf8", flag: "wx" });
      const muxResult = await run(
        "SINGLE_PASS_JOIN",
        "串接分段並封裝原音（串流複製）",
        [
          ...common,
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listPath,
          // The sound spans the whole timeline; a cancelled picture ends earlier.
          ...(usable < segmentCount || cancelled ? ["-t", ffmpegNumber(usableMs / 1000)] : []),
          "-i",
          audio.outputPath,
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-c",
          "copy",
          // No -shortest: with stream copy it cuts on packet boundaries and
          // drops the last frames. Both streams already span the timeline.
          "-map_metadata",
          "-1",
          "-progress",
          "pipe:1",
          "-nostats",
          job.outputPath,
        ],
        job.outputPath,
        job.expectedDurationMs,
        cancelled ? undefined : job.signal,
        () => undefined,
      );
      return {
        cancelled: cancelled || Boolean(muxResult && muxResult.cancelled),
        segmentCount,
        resumedSegmentCount,
      };
    } finally {
      job.signal?.removeEventListener("abort", forwardAbort);
      await Promise.all(
        workFiles
          .filter((file) => file !== job.outputPath)
          .map((file) => rm(file, { force: true }).catch(() => undefined)),
      );
    }
  }

  private async buildResumableIntermediates(
    originalInputs: ConcatInput[],
    transitionSeconds: TransitionDurationSec,
    resolution: PreviewResolution,
    videoCodec: RenderVideoCodec,
    portrait: boolean,
    sourceAudioVolumePercent: number,
    audioProtection: AudioProtectionOptions,
    checkpoint: RenderCheckpointRecord,
    maximumInputs: number,
    filterComplexThreads: number,
    encoderThreads: number,
    diskMonitor: RenderDiskMonitor,
    activeFfmpegPids: Set<number>,
    onFfmpegStarted: () => void,
    overallExpectedDurationMs: number,
    signal: AbortSignal | undefined,
    onProgress: (progress: ConcatRenderProgress) => void,
  ): Promise<{ inputs: ConcatInput[]; stageCount: number; resumedSegmentCount: number }> {
    await mkdir(checkpoint.workRoot, { recursive: true });
    // Stage files hold the clip sound too. Legacy (v2) keys never said how it was made, so those files are not reused.
    const sound = soundKey(audioProtection);
    const stageSoundKey = { ...sound, sourceAudioVolumePercent };
    let current = originalInputs;
    let level = 0;
    let completedJobs = 0;
    // Per-job FFmpeg percent for jobs still running; with concurrent workers the
    // aggregate must sum all of them instead of trusting whichever reported last.
    const stageProgress = new StageProgressTracker(70);
    let resumedSegmentCount = 0;
    let simulatedCount = originalInputs.length;
    let totalJobs = 0;
    while (simulatedCount > maximumInputs) {
      simulatedCount = Math.ceil(simulatedCount / maximumInputs);
      totalJobs += simulatedCount;
    }
    checkpoint.totalSegmentCount = totalJobs;
    await this.checkpoints.save(checkpoint);
    // Resume from the deepest fully materialized level. Earlier levels may have
    // been dependency-collected after their validated replacements were saved.
    const sourceContinuity = originalInputs.every(
      (input) =>
        !input.observedSourceVersion ||
        sourceVersionPrecedesCheckpoint(input.observedSourceVersion, checkpoint.createdAt),
    );
    const expectedByLevel: number[] = [];
    const expectedIdsByLevel: string[][] = [];
    let expectedCount = originalInputs.length;
    let expectedInputKeys: unknown[] = originalInputs.map((input) => input.checkpointKey);
    let expectedLevel = 0;
    while (expectedCount > maximumInputs) {
      const groupedKeys: unknown[][] = [];
      for (let index = 0; index < expectedInputKeys.length; index += maximumInputs)
        groupedKeys.push(expectedInputKeys.slice(index, index + maximumInputs));
      const expectedIds = groupedKeys.map((inputs) =>
        checkpointKey({
          segmentPipelineVersion: 3,
          level: expectedLevel,
          inputs,
          transitionSeconds,
          resolution,
          portrait,
          ...stageSoundKey,
        }),
      );
      expectedInputKeys = expectedIds;
      expectedCount = expectedInputKeys.length;
      expectedByLevel.push(expectedCount);
      expectedIdsByLevel.push(expectedIds);
      expectedLevel += 1;
    }
    for (let candidateLevel = expectedByLevel.length; candidateLevel >= 1; candidateLevel -= 1) {
      const candidates = checkpoint.segments
        .filter((segment) => segment.level === candidateLevel && segment.status === "COMPLETED")
        .sort((left, right) => left.index - right.index);
      if (candidates.length !== expectedByLevel[candidateLevel - 1]) continue;
      // A technically valid MKV is not sufficient proof that it belongs to
      // this timeline. Match the deterministic per-level render keys before
      // accepting a whole completed level from a legacy checkpoint.
      const expectedIds = expectedIdsByLevel[candidateLevel - 1];
      const v3KeysMatch = sourceContinuity && candidates.every((segment, index) => segment.id === expectedIds[index]);
      if (!v3KeysMatch) continue;
      const validity = await Promise.all(candidates.map((segment) => this.checkpoints.validateSegment(segment)));
      if (!validity.every(Boolean)) continue;
      current = candidates.map((segment) => ({
        sourcePath: segment.outputPath,
        sourceVideoCodec: "h264",
        durationMs: segment.durationMs,
        hasAudio: true,
        checkpointKey: segment.id,
      }));
      level = candidateLevel;
      resumedSegmentCount = candidates.length;
      completedJobs = checkpoint.segments.filter(
        (segment) =>
          segment.level <= candidateLevel && (segment.status === "COMPLETED" || segment.status === "RELEASED"),
      ).length;
      break;
    }
    const runtimePolicy = runtimePolicyFor(checkpoint.request, originalInputs.length);
    let adaptiveState: AdaptiveConcurrencyState = {
      currentJobs: Math.min(runtimePolicy.initialParallelJobs, runtimePolicy.maximumParallelJobs),
    };
    let lastDiskSnapshotAt = 0;
    let requestedDiskPause: DiskSpacePauseError | undefined;
    let wavePeakResources: Awaited<ReturnType<typeof captureSystemResources>> | undefined;
    const committedBytesByVolume: Record<string, number> = {};
    let locationSelectionTail = Promise.resolve();

    while (current.length > maximumInputs) {
      const groups = groupLowMemoryInputs(current, maximumInputs);
      const next = new Array<ConcatInput>(groups.length);
      const renderGroup = async (groupIndex: number) => {
        if (signal?.aborted) throw new DOMException("分段轉檔已取消。", "AbortError");
        let stageInputs = withLocalPhotoSoundIndexes(groups[groupIndex]);
        let reducedVoiceFiles: string[] = [];
        const decodeBackend = hardwareDecodeBackendFor(videoCodec);
        let decodedByHardware = hardwareDecodeIndexes(stageInputs, Boolean(decodeBackend), portrait);
        const stagePlanFor = (decodeIndexes: ReadonlySet<number>) =>
          buildConcatFilterGraph(
            stageInputs,
            transitionSeconds,
            resolution,
            [],
            sourceAudioVolumePercent,
            portrait,
            audioProtection,
            {
              inputsAreNormalized: level > 0,
              skipFinalDynamics: true,
              hardwareDecodedInputIndexes: decodeIndexes,
            },
          );
        let stagePlan = stagePlanFor(decodedByHardware);
        const stem = `level-${level + 1}-part-${String(groupIndex + 1).padStart(3, "0")}`;
        const segmentId = checkpointKey({
          segmentPipelineVersion: 3,
          level,
          inputs: stageInputs.map((input) => input.checkpointKey),
          transitionSeconds,
          resolution,
          portrait,
          ...stageSoundKey,
        });
        let preserveStagePartial = false;
        let segment = checkpoint.segments.find((item) => item.id === segmentId);
        if (sourceContinuity && segment?.status === "COMPLETED" && (await this.checkpoints.validateSegment(segment))) {
          next[groupIndex] = {
            // A v0.80 recovery checkpoint may reference a verified segment in
            // the read-only v0.79 work root. Reuse that exact path; deriving a
            // new work-root path would silently point at a file that does not
            // exist and would discard 20+ hours of reusable work.
            sourcePath: segment.outputPath,
            sourceVideoCodec: "h264",
            durationMs: stagePlan.expectedDurationMs,
            hasAudio: true,
            checkpointKey: segmentId,
          };
          completedJobs += 1;
          resumedSegmentCount += 1;
          onProgress({
            phase: "RENDERING",
            percent: totalJobs ? Math.min(70, (completedJobs / totalJobs) * 70) : 0,
            outTimeMs: Math.round((completedJobs / Math.max(1, totalJobs)) * overallExpectedDurationMs),
            expectedDurationMs: overallExpectedDurationMs,
            currentSegment: `沿用已完成片段 ${completedJobs}/${totalJobs}`,
            segmentIndex: completedJobs,
            segmentCount: totalJobs,
          });
          return stagePlan.expectedDurationMs;
        }
        const estimatedJobBytes = estimatedIntermediateBytes(
          stagePlan.expectedDurationMs,
          resolution,
          runtimePolicy.resourceProfile ?? "BALANCED",
        );
        let selectedLocation: ReturnType<typeof selectRenderTempForNextJob>;
        const previousSelection = locationSelectionTail;
        let releaseSelection!: () => void;
        locationSelectionTail = new Promise<void>((resolve) => {
          releaseSelection = resolve;
        });
        await previousSelection;
        try {
          const configs = checkpoint.request.tempLocations?.length
            ? checkpoint.request.tempLocations
            : checkpoint.tempLocations?.length
              ? checkpoint.tempLocations
              : [
                  {
                    id: "primary",
                    path: path.dirname(checkpoint.workRoot),
                    role: "PRIMARY" as const,
                    enabled: true,
                    allowFallback: true,
                  },
                ];
          const statuses = await probeRenderTempLocations(configs, committedBytesByVolume);
          selectedLocation = selectRenderTempForNextJob(
            statuses.map((status) => ({
              config: status,
              freeBytes: status.freeBytes,
              capacityBytes: status.capacityBytes,
              committedBytes: status.committedBytes,
              writable: status.unavailableReason !== "UNWRITABLE",
            })),
            estimatedJobBytes,
            checkpoint.request.tempLocationSelection ?? "AUTO",
          );
          if (selectedLocation) {
            committedBytesByVolume[selectedLocation.volume] =
              (committedBytesByVolume[selectedLocation.volume] ?? 0) + estimatedJobBytes;
          }
        } finally {
          releaseSelection();
        }
        if (!selectedLocation) {
          const snapshot = await diskMonitor.snapshot("BEFORE_SEGMENT_ASSIGNMENT", segmentId);
          throw new DiskSpacePauseError(
            "所有 Render TEMP 磁碟都無法在保留安全空間後容納下一個片段；已在排程前安全暫停。",
            snapshot,
          );
        }
        const locationRoot =
          path.resolve(selectedLocation.path) === path.resolve(path.dirname(checkpoint.workRoot))
            ? checkpoint.workRoot
            : path.join(selectedLocation.path, path.basename(checkpoint.workRoot));
        await mkdir(locationRoot, { recursive: true });
        checkpoint.ownedWorkRoots ??= [checkpoint.workRoot];
        if (!checkpoint.ownedWorkRoots.some((root) => path.resolve(root) === path.resolve(locationRoot))) {
          checkpoint.ownedWorkRoots.push(locationRoot);
        }
        const stageOutputPath = path.join(locationRoot, `${stem}-${segmentId}.mkv`);
        const partialStagePath = path.join(locationRoot, `.${stem}-${segmentId}.partial.mkv`);
        const filterScriptPath = path.join(locationRoot, `.${stem}-${segmentId}.filtergraph.txt`);
        await diskMonitor.reserveTempJob(segmentId, selectedLocation.locationId, partialStagePath, estimatedJobBytes);
        if (!segment) {
          segment = {
            id: segmentId,
            level: level + 1,
            index: groupIndex + 1,
            status: "PENDING",
            outputPath: stageOutputPath,
            tempLocationId: selectedLocation.locationId,
            volume: selectedLocation.volume,
            durationMs: stagePlan.expectedDurationMs,
            renderProfile: checkpoint.mode,
            codec: videoCodec.endsWith("_NVENC") ? "H264_NVENC" : videoCodec.endsWith("_QSV") ? "H264_QSV" : "H264",
            resolution,
            fps: "30000/1001",
            pixelFormat: "yuv420p",
            audioFormat: INTERMEDIATE_AUDIO_FORMAT,
            soundTimingVersion: sound.soundTimingVersion,
            ...(sound.voiceDuckingVersion === undefined ? {} : { voiceDuckingVersion: sound.voiceDuckingVersion }),
          };
          checkpoint.segments.push(segment);
        } else {
          segment.status = "PENDING";
          segment.lastError = undefined;
          segment.outputPath = stageOutputPath;
          segment.tempLocationId = selectedLocation.locationId;
          segment.volume = selectedLocation.volume;
          segment.durationMs = stagePlan.expectedDurationMs;
          segment.audioFormat = INTERMEDIATE_AUDIO_FORMAT;
        }
        await this.checkpoints.save(checkpoint);
        await rm(partialStagePath, { force: true });
        await rm(filterScriptPath, { force: true });
        try {
          if (level === 0) {
            const reduced = await this.withReducedVoices(
              stageInputs,
              audioProtection,
              path.join(locationRoot, `.${stem}-${segmentId}`),
              signal,
              (currentSegment) => {
                const percent = stageProgress.report(segmentId, 0, completedJobs, totalJobs);
                onProgress({
                  phase: "RENDERING",
                  percent,
                  outTimeMs: Math.round((percent / 100) * overallExpectedDurationMs),
                  expectedDurationMs: overallExpectedDurationMs,
                  currentSegment,
                });
              },
            );
            stageInputs = reduced.inputs;
            reducedVoiceFiles = reduced.files;
            stagePlan = stagePlanFor(decodedByHardware);
          }
          await writeFile(filterScriptPath, stagePlan.filterGraph, { encoding: "utf8", flag: "wx" });
          const runStage = async () =>
            this.ffmpegRunner(
              this.ffmpegExecutable,
              [
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                ...buildInputArguments(stageInputs, this.photoSoundPath, [], [], decodedByHardware, decodeBackend),
                "-filter_complex_threads",
                String(filterComplexThreads),
                "-/filter_complex",
                filterScriptPath,
                "-map",
                `[${stagePlan.videoOutputLabel}]`,
                "-map",
                `[${stagePlan.audioOutputLabel}]`,
                ...buildIntermediateVideoCodecArgs(videoCodec, resolution, runtimePolicy.resourceProfile ?? "BALANCED"),
                "-threads",
                String(encoderThreads),
                "-pix_fmt",
                "yuv420p",
                "-r",
                "30000/1001",
                "-map_metadata",
                "-1",
                "-metadata:s:v:0",
                "rotate=0",
                // Lossless stage audio: AAC adds an uncompensated 1024-sample
                // encoder delay in Matroska, so every reduction level used to
                // shift the program audio ~21 ms later than the picture.
                "-c:a",
                "flac",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-shortest",
                "-progress",
                "pipe:1",
                "-nostats",
                partialStagePath,
              ],
              stagePlan.expectedDurationMs,
              signal,
              (progress) => {
                const percent = stageProgress.report(segmentId, progress.percent, completedJobs, totalJobs);
                onProgress({
                  phase: "RENDERING",
                  percent,
                  outTimeMs: Math.round((percent / 100) * overallExpectedDurationMs),
                  expectedDurationMs: overallExpectedDurationMs,
                  currentSegment: `正在建立片段 ${groupIndex + 1}/${groups.length}（同時 ${activeFfmpegPids.size || 1} 個工作）`,
                  segmentIndex: completedJobs + 1,
                  segmentCount: totalJobs,
                  ...(progress.resourceUsage ? { resourceUsage: progress.resourceUsage } : {}),
                  ...(progress.resourceUsage?.diskUsage ? { diskStatus: progress.resourceUsage.diskUsage } : {}),
                });
              },
              {
                outputPath: checkpoint.outputPath,
                workingPaths: [checkpoint.workRoot, partialStagePath],
                currentSegment: `片段 ${completedJobs + 1}/${totalJobs}`,
                segmentIndex: completedJobs + 1,
                segmentCount: totalJobs,
                onProcessStarted: (pid) => {
                  onFfmpegStarted();
                  activeFfmpegPids.add(pid);
                },
                onProcessFinished: (pid) => activeFfmpegPids.delete(pid),
                getActiveProcessIds: () => [...activeFfmpegPids],
                encoderName: encoderName(videoCodec, true),
                decoderName: decoderName(decodedByHardware, decodeBackend),
                onResourceSnapshot: async (snapshot) => {
                  checkpoint.latestResources = snapshot;
                  wavePeakResources = peakSystemResources(wavePeakResources, snapshot);
                  if (snapshot.currentJobs && snapshot.ffmpegPrivateBytes) {
                    adaptiveState.observedPeakPerJobBytes = Math.max(
                      adaptiveState.observedPeakPerJobBytes ?? 0,
                      snapshot.ffmpegPrivateBytes / snapshot.currentJobs,
                    );
                  }
                  await this.checkpoints.appendDiagnostic(checkpoint, {
                    event: "RUNTIME_RESOURCE",
                    segmentId,
                    resources: snapshot,
                  });
                  if (Date.now() - lastDiskSnapshotAt >= 30_000) {
                    lastDiskSnapshotAt = Date.now();
                    const disk = await diskMonitor.snapshot("SEGMENT_RUNNING", segmentId);
                    snapshot.diskUsage = disk;
                    checkpoint.diskState = {
                      status: "RUNNING",
                      lastSnapshot: disk,
                      requiredAdditionalBytes: disk.requiredAdditionalBytes,
                      completedSegmentCount: checkpoint.segments.filter((item) => item.status === "COMPLETED").length,
                      resumable: true,
                    };
                    await this.checkpoints.save(checkpoint);
                    if (disk.pressureLevel === "EMERGENCY") {
                      requestedDiskPause = new DiskSpacePauseError(
                        `磁碟空間接近安全下限；目前工作完成後將安全暫停。請至少再釋放 ${(disk.requiredAdditionalBytes / 1024 ** 3).toFixed(1)} GB。`,
                        disk,
                      );
                    }
                  }
                },
              },
            );
          let runResult: void | { cancelled: boolean; outTimeMs: number };
          try {
            runResult = await runStage();
          } catch (error) {
            if (!decodedByHardware.size || !isHardwareDecodeFailure(error)) throw error;
            await this.checkpoints.appendDiagnostic(checkpoint, {
              event: "HARDWARE_DECODE_FALLBACK",
              segmentId,
              decoder: decodeBackend === "CUDA" ? "NVIDIA CUDA/NVDEC" : "Windows D3D11",
              fallback: "CPU software decode",
              error: error instanceof Error ? error.message : String(error),
            });
            decodedByHardware = new Set();
            stagePlan = stagePlanFor(decodedByHardware);
            await rm(partialStagePath, { force: true });
            await rm(filterScriptPath, { force: true });
            await writeFile(filterScriptPath, stagePlan.filterGraph, { encoding: "utf8", flag: "wx" });
            runResult = await runStage();
          }
          if (runResult?.cancelled) throw new DOMException("分段轉檔已取消。", "AbortError");
          await finalizePartialOutput(partialStagePath, stageOutputPath);
          const outputStat = await stat(stageOutputPath);
          if (!outputStat.isFile() || outputStat.size <= 0) throw new Error("低記憶體分段暫存檔驗證失敗。");
          await this.checkpoints.completeSegment(checkpoint, segment);
          next[groupIndex] = {
            sourcePath: stageOutputPath,
            sourceVideoCodec: "h264",
            durationMs: stagePlan.expectedDurationMs,
            hasAudio: true,
            checkpointKey: segmentId,
          };
          stageProgress.finish(segmentId);
          completedJobs += 1;
          return stagePlan.expectedDurationMs;
        } catch (error) {
          stageProgress.finish(segmentId);
          segment.status = "FAILED";
          segment.lastError = error instanceof Error ? error.message : String(error);
          checkpoint.lastError = segment.lastError;
          const enospc = isEnospcError(error);
          const diskPause = error instanceof DiskSpacePauseError;
          if (enospc || diskPause) {
            const disk = diskPause ? error.snapshot : await diskMonitor.snapshot("SEGMENT_ENOSPC", segmentId);
            preserveStagePartial = existsSync(partialStagePath);
            if (preserveStagePartial) {
              const partialStat = await stat(partialStagePath).catch(() => undefined);
              checkpoint.recoverablePartial = partialStat
                ? {
                    path: partialStagePath,
                    sizeBytes: partialStat.size,
                    recordedAt: new Date().toISOString(),
                  }
                : undefined;
            }
            checkpoint.concatStatus = "PAUSED_DISK_SPACE";
            checkpoint.diskState = {
              status: enospc ? "FAILED_ENOSPC" : "PAUSED_DISK_SPACE",
              lastSnapshot: disk,
              failedPath: partialStagePath,
              requiredAdditionalBytes: disk.requiredAdditionalBytes,
              completedSegmentCount: checkpoint.segments.filter((item) => item.status === "COMPLETED").length,
              resumable: true,
            };
          } else checkpoint.concatStatus = "FAILED";
          await this.checkpoints.save(checkpoint);
          await this.checkpoints.appendDiagnostic(checkpoint, {
            event: "SEGMENT_FAILED",
            segmentId,
            error: segment.lastError,
            resources: checkpoint.latestResources,
          });
          if (enospc || diskPause) {
            const required = checkpoint.diskState?.requiredAdditionalBytes ?? 0;
            throw new DiskSpacePauseError(
              required > 0
                ? `轉檔因磁碟空間不足而暫停；已完成片段與可檢驗 partial 保留。請至少再釋放 ${(required / 1024 ** 3).toFixed(1)} GB 後繼續轉檔。`
                : "轉檔因磁碟空間不足而暫停；已完成片段與可檢驗 partial 保留。請重新檢查工作磁碟後繼續。",
              checkpoint.diskState!.lastSnapshot!,
              partialStagePath,
              true,
            );
          }
          throw error;
        } finally {
          diskMonitor.releaseTempJob(segmentId);
          committedBytesByVolume[selectedLocation.volume] = Math.max(
            0,
            (committedBytesByVolume[selectedLocation.volume] ?? 0) - estimatedJobBytes,
          );
          if (!preserveStagePartial) await rm(partialStagePath, { force: true });
          await rm(filterScriptPath, { force: true });
          await Promise.all(reducedVoiceFiles.map((file) => rm(file, { force: true })));
        }
      };

      let groupCursor = 0;
      while (groupCursor < groups.length) {
        if (signal?.aborted) throw new DOMException("分段轉檔已取消。", "AbortError");
        await this.renderCommands?.waitAtSafeBoundary(
          signal,
          `已完成 ${completedJobs}/${totalJobs} 個中繼分段，等待繼續。`,
        );
        if (requestedDiskPause) throw requestedDiskPause;
        try {
          const disk = await diskMonitor.assertSafeBoundary("BEFORE_SEGMENT_WAVE", `${completedJobs + 1}/${totalJobs}`);
          checkpoint.diskState = {
            status: "RUNNING",
            lastSnapshot: disk,
            requiredAdditionalBytes: disk.requiredAdditionalBytes,
            completedSegmentCount: checkpoint.segments.filter((item) => item.status === "COMPLETED").length,
            resumable: true,
          };
          await this.checkpoints.save(checkpoint);
        } catch (error) {
          if (!(error instanceof DiskSpacePauseError)) throw error;
          checkpoint.concatStatus = "PAUSED_DISK_SPACE";
          checkpoint.lastError = error.message;
          checkpoint.diskState = {
            status: "PAUSED_DISK_SPACE",
            lastSnapshot: error.snapshot,
            failedPath: error.failedPath,
            requiredAdditionalBytes: error.snapshot.requiredAdditionalBytes,
            completedSegmentCount: checkpoint.segments.filter((item) => item.status === "COMPLETED").length,
            resumable: true,
          };
          await this.checkpoints.save(checkpoint);
          onProgress({
            phase: "PAUSED_DISK_SPACE",
            percent: totalJobs ? Math.min(70, (completedJobs / totalJobs) * 70) : 0,
            outTimeMs: Math.round((completedJobs / Math.max(1, totalJobs)) * overallExpectedDurationMs),
            expectedDurationMs: overallExpectedDurationMs,
            currentSegment: error.message,
            segmentIndex: completedJobs,
            segmentCount: totalJobs,
            diskStatus: error.snapshot,
          });
          throw error;
        }
        const { resources, gate } = await this.waitForRenderResources(
          checkpoint,
          runtimePolicy,
          adaptiveState,
          activeFfmpegPids,
          signal,
          (reason, resourceUsage) =>
            onProgress({
              phase: "WAITING_FOR_MEMORY",
              percent: totalJobs ? Math.min(70, (completedJobs / totalJobs) * 70) : 0,
              outTimeMs: Math.round((completedJobs / Math.max(1, totalJobs)) * overallExpectedDurationMs),
              expectedDurationMs: overallExpectedDurationMs,
              currentSegment: reason,
              segmentIndex: completedJobs + 1,
              segmentCount: totalJobs,
              resourceUsage,
            }),
        );
        adaptiveState = gate;
        let waveSize = Math.min(adaptiveState.currentJobs, groups.length - groupCursor);
        if (runtimePolicy.maximumRenderTempBytes) {
          waveSize = affordableWaveSize(
            groups
              .slice(groupCursor, groupCursor + waveSize)
              .map((group) =>
                estimatedIntermediateBytes(
                  Math.max(
                    0,
                    group.reduce((duration, item) => duration + item.durationMs, 0) -
                      transitionSeconds * 1000 * Math.max(0, group.length - 1),
                  ),
                  resolution,
                  runtimePolicy.resourceProfile ?? "BALANCED",
                ),
              ),
            runtimePolicy.maximumRenderTempBytes - (resources.renderWorkingBytes ?? 0),
          );
          if (waveSize < 1) {
            const snapshot = await diskMonitor.snapshot("TEMP_BUDGET_WAIT", `${completedJobs + 1}/${totalJobs}`);
            throw new DiskSpacePauseError(
              `Render TEMP 已達到使用者設定上限；已在安全邊界暫停。請提高 TEMP 上限、清理可重建工作檔，或改用低磁碟模式。`,
              snapshot,
            );
          }
        }
        const waveIndexes = Array.from({ length: waveSize }, (_, offset) => groupCursor + offset);
        const waveStartedAt = Date.now();
        wavePeakResources = undefined;
        await this.checkpoints.appendDiagnostic(checkpoint, {
          event: "ADAPTIVE_WAVE_STARTED",
          level: level + 1,
          jobs: waveSize,
          policy: runtimePolicy,
          resources,
        });
        const settled = await Promise.allSettled(waveIndexes.map((groupIndex) => renderGroup(groupIndex)));
        const failure = settled.find((item): item is PromiseRejectedResult => item.status === "rejected");
        if (failure) throw failure.reason;
        const renderedDurationMs = settled.reduce(
          (sum, item) => sum + (item.status === "fulfilled" ? item.value : 0),
          0,
        );
        const elapsedMs = Math.max(1, Date.now() - waveStartedAt);
        const throughput = renderedDurationMs / elapsedMs;
        const after = await captureSystemResources(checkpoint.outputPath, {
          ffmpegPids: [...activeFfmpegPids],
          currentJobs: activeFfmpegPids.size,
          workingPaths: [checkpoint.workRoot],
          tempPath: checkpoint.workRoot,
        });
        // Resource samples arrive from the child-process monitor callback. TypeScript
        // cannot prove that the callback ran before this point, so preserve the
        // explicit runtime guard while giving the narrowed value a stable type.
        const measuredWavePeak = wavePeakResources as SystemResourceSnapshot | undefined;
        const decisionResources = measuredWavePeak
          ? {
              ...after,
              cpuUsagePercent: measuredWavePeak.cpuUsagePercent,
              gpuUsagePercent: measuredWavePeak.gpuUsagePercent,
              gpuEncodeUsagePercent: measuredWavePeak.gpuEncodeUsagePercent,
              gpuDecodeUsagePercent: measuredWavePeak.gpuDecodeUsagePercent,
              gpuComputeUsagePercent: measuredWavePeak.gpuComputeUsagePercent,
              ffmpegPrivateBytes: measuredWavePeak.ffmpegPrivateBytes,
              currentJobs: waveSize,
            }
          : after;
        const decision = decideAdaptiveConcurrency(runtimePolicy, adaptiveState, decisionResources, throughput);
        await this.checkpoints.appendDiagnostic(checkpoint, {
          event: "ADAPTIVE_WAVE_COMPLETED",
          level: level + 1,
          jobs: waveSize,
          elapsedMs,
          renderedDurationMs,
          throughput,
          nextJobs: decision.currentJobs,
          decision: decision.reason,
          resources: after,
        });
        adaptiveState = decision;
        groupCursor += waveSize;
      }
      const releasedBytes = await this.checkpoints.releaseConsumedSegments(
        checkpoint,
        current.map((item) => item.sourcePath),
      );
      if (releasedBytes > 0) {
        await this.checkpoints.appendDiagnostic(checkpoint, {
          event: "DEPENDENCY_GC",
          level,
          releasedBytes,
          reason: "all downstream replacements validated",
        });
      }
      current = next;
      level += 1;
    }
    return { inputs: current, stageCount: completedJobs + 1, resumedSegmentCount };
  }

  async render(
    request: ConcatRenderRequest,
    outputPath: string,
    signal?: AbortSignal,
    onProgress: (progress: ConcatRenderProgress) => void = () => undefined,
    options: {
      allowOverwrite?: boolean;
      /** The sound the caller already looked up; present but undefined means there is none. */
      photoSound?: PhotoSoundFile;
    } = {},
  ): Promise<ConcatRenderResult> {
    // No-clobber is the default: only an explicit, user-confirmed overwrite may replace an existing file.
    const allowOverwrite = options.allowOverwrite === true;
    if (!Array.isArray(request.orderedAssetIds)) throw new Error("影片片段順序格式無效。");
    const purpose = request.purpose ?? "CONCAT";
    if (purpose !== "CONCAT" && purpose !== "INTRO" && purpose !== "CLIP" && purpose !== "SHORTS")
      throw new Error("預覽輸出用途無效。");
    if (request.orderedAssetIds.length < 1)
      throw new Error(
        purpose === "INTRO"
          ? "至少需要一個片段才能產出 Intro 預覽。"
          : purpose === "CLIP"
            ? "至少需要一個固定時間段才能輸出。"
            : "正片沒有可供輸出的保留片段。",
      );
    const projectContext = this.store.getProjectContext();
    const audioProcessing = sanitizeAudioProcessingOptions(request.audioProcessing);
    const videoCodec = request.videoCodec ?? "H264";
    if (
      videoCodec !== "H264_NVENC" &&
      videoCodec !== "H265_NVENC" &&
      videoCodec !== "H265_QSV" &&
      videoCodec !== "H265" &&
      videoCodec !== "H264_QSV" &&
      videoCodec !== "H264"
    )
      throw new Error("影片編碼格式無效。只支援 NVIDIA NVENC、Intel QSV 或 CPU H.265／H.264。");
    await this.hardwareService?.assertCodecAvailable(videoCodec);
    if (path.extname(outputPath).toLowerCase() !== ".mp4") throw new Error("串連預覽必須輸出為 MP4。");
    onProgress({ phase: "PREPARING", percent: 0, outTimeMs: 0, expectedDurationMs: 0 });
    for (const assetId of new Set(request.orderedAssetIds)) {
      assertSafeHexId(assetId, "Asset ID");
      await this.sources.ensureMetadata(assetId, signal, projectContext);
    }
    if (!this.store.isCurrentProjectContext(projectContext))
      throw new Error("轉檔預檢期間專案已切換，請重新選擇片段。");
    // Metadata refresh may update the timeline; validate against one fresh
    // snapshot and use that same snapshot for video, audio, subtitles and cache keys.
    // User edits during later awaits affect the next render, not this one.
    const project = this.store.getProject();
    let shortsIntroSegments: IntroSuggestion[] = [];
    let shortsMainSelections: RenderClipSelection[] = [];
    const introTargetDurationMs = project.introTargetDurationMs ?? DEFAULT_INTRO_TARGET_DURATION_MS;
    const outputIntroSegments = introSegmentsForOutput(project.introSegments, project.introSegmentMaxDurationMs);
    if (purpose === "CONCAT") {
      // Without this check an unread clip simply disappears from the finished video.
      const missingDuration = missingDurationMessage(project);
      if (missingDuration) throw new Error(missingDuration);
      const introPrefix = request.prependIntro ? outputIntroSegments : [];
      if (request.prependIntro) {
        if (!introPrefix.length) throw new Error("已選擇自動串接片頭，但目前沒有已確認的 Intro 片段。");
        if (introPrefix.length > INTRO_MAX_SEGMENTS) throw new Error(`Intro 最多只能串接 ${INTRO_MAX_SEGMENTS} 段。`);
        if (introPrefix.some((clip) => clip.outMs - clip.inMs < INTRO_EDIT_MIN_SEGMENT_MS))
          throw new Error(`Intro 輸出片段至少需要 ${INTRO_EDIT_MIN_SEGMENT_MS / 1000} 秒。`);
        if (introPrefix.reduce((sum, clip) => sum + clip.outMs - clip.inMs, 0) > introTargetDurationMs)
          throw new Error(`Intro 總長超過目前設定的 ${Math.round(introTargetDurationMs / 1000)} 秒。`);
      }
      const expected = [...introPrefix, ...mainRenderSelections(project)];
      const transitionMs = request.transitionSeconds * 1000;
      const tooShort = expected.findIndex((clip) => isTooShortForTransition(clip.outMs - clip.inMs, transitionMs));
      if (expected.length > 1 && tooShort >= 0) {
        const { assetId, inMs, outMs } = expected[tooShort];
        const fileName = project.sources.find((asset) => asset.id === assetId)?.fileName ?? assetId;
        throw new Error(tooShortClipMessage(tooShort + 1, fileName, outMs - inMs, transitionMs));
      }
      const requested = request.clipSelections;
      if (
        !requested ||
        expected.length !== requested.length ||
        expected.some(
          (clip, index) =>
            clip.assetId !== requested[index]?.assetId ||
            clip.inMs !== requested[index]?.inMs ||
            clip.outMs !== requested[index]?.outMs ||
            clip.mediaInsertionId !== requested[index]?.mediaInsertionId,
        )
      ) {
        throw new Error("串連要求與目前片頭／正片保留片段不一致；待決定或已排除範圍不可輸出。");
      }
      if (
        request.orderedAssetIds.length !== expected.length ||
        request.orderedAssetIds.some((id, index) => id !== expected[index].assetId)
      ) {
        throw new Error("串連來源順序與目前正片保留片段不一致。");
      }
    } else if (purpose === "INTRO") {
      const expected = outputIntroSegments;
      const requested = request.clipSelections;
      if (
        !requested ||
        expected.length !== requested.length ||
        expected.some(
          (clip, index) =>
            clip.assetId !== requested[index]?.assetId ||
            clip.inMs !== requested[index]?.inMs ||
            clip.outMs !== requested[index]?.outMs,
        )
      ) {
        throw new Error("Intro 輸出要求與目前已確認的片頭片段不一致。");
      }
      if (expected.length > INTRO_MAX_SEGMENTS) throw new Error(`Intro 最多只能輸出 ${INTRO_MAX_SEGMENTS} 段。`);
      if (expected.some((clip) => clip.outMs - clip.inMs < INTRO_EDIT_MIN_SEGMENT_MS))
        throw new Error(`Intro 輸出片段至少需要 ${INTRO_EDIT_MIN_SEGMENT_MS / 1000} 秒。`);
      if (expected.reduce((sum, clip) => sum + clip.outMs - clip.inMs, 0) > introTargetDurationMs)
        throw new Error(`Intro 總長超過目前設定的 ${Math.round(introTargetDurationMs / 1000)} 秒。`);
    } else if (purpose === "CLIP") {
      const requested = request.clipSelections;
      if (request.resolution !== "4K") throw new Error("最高解析度時間段固定輸出為 4K（3840×2160）。");
      if (
        request.orderedAssetIds.length !== 1 ||
        requested?.length !== 1 ||
        requested[0].assetId !== request.orderedAssetIds[0]
      )
        throw new Error("固定時間段輸出只能包含一個專案影片片段。");
      if (request.prependIntro || request.subtitleBurnIn?.enabled) throw new Error("固定時間段輸出不串接片頭或字幕。");
    } else {
      if (!request.shortsPortrait) throw new Error("Shorts 必須使用 9:16 直式輸出。");
      if (request.shortsSource !== undefined && request.shortsSource !== "INTRO" && request.shortsSource !== "MAIN")
        throw new Error("Shorts 片段來源無效。");
      const requested = request.clipSelections;
      if (
        !requested?.length ||
        request.orderedAssetIds.length !== requested.length ||
        request.orderedAssetIds.some((id, index) => id !== requested[index].assetId)
      )
        throw new Error("Shorts 至少需要一段已選片段，且來源順序應一致。");
      if (request.shortsSource === "MAIN") shortsMainSelections = resolveShortsMainSelections(project, requested);
      else shortsIntroSegments = resolveShortsIntroSelections(project, requested);
      if (request.prependIntro) throw new Error("Shorts 不會靜默串接 16:9 Intro；請在 Shorts 頁明確選擇片段。");
      // Timeline subtitles refer to the persisted order; refuse edited subsets
      // rather than silently burning subtitles onto the wrong clip.
      if (request.subtitleBurnIn?.enabled) {
        const sameTimeline =
          request.shortsSource === "MAIN"
            ? JSON.stringify(shortsMainSelections) === JSON.stringify(mainRenderSelections(project))
            : shortsIntroSegments.length === outputIntroSegments.length &&
              shortsIntroSegments.every((segment, index) => segment.id === outputIntroSegments[index].id);
        if (!sameTimeline) throw new Error("刪減或重新排序的 Shorts 尚未支援對應字幕；請關閉字幕嵌入後輸出。");
      }
    }
    // The default look leaves no trace in the request, so finished segments of unframed Shorts stay reusable.
    const shortsFraming = purpose === "SHORTS" ? normalizeShortsFraming(request.shortsFraming) : undefined;
    if (shortsFraming?.mode === "CROP") request.shortsFraming = shortsFraming;
    else delete request.shortsFraming;
    const mainStartCard =
      purpose === "CONCAT" && request.prependIntro
        ? validateMainStartCardOptions(request.mainStartCard ?? DEFAULT_MAIN_START_CARD_OPTIONS)
        : undefined;
    const parsed = path.parse(outputPath);
    const renderId = randomUUID();
    const startCardText = mainStartCard ? buildStartCardAss(mainStartCard).content : "";
    const startCardAssPath = mainStartCard
      ? path.join(parsed.dir, `.${parsed.name}.${renderId}.main-start-card.ass`)
      : "";
    const watermarkSettings = normalizeWatermarkSettings(project.watermarkSettings);
    const watermarkActive = request.includeWatermark !== false && watermarkAppliesToPurpose(watermarkSettings, purpose);
    const watermarkTextPaths = watermarkActive
      ? {
          chinese: path.join(parsed.dir, `.${parsed.name}.${renderId}.watermark-zh.txt`),
          english: path.join(parsed.dir, `.${parsed.name}.${renderId}.watermark-en.txt`),
        }
      : undefined;

    const snapshotAssets = new Map(project.sources.map((asset) => [asset.id, asset]));
    const assetsById = new Map<string, SourceAsset>();
    for (const assetId of new Set(request.orderedAssetIds)) {
      const asset = snapshotAssets.get(assetId);
      if (!asset) throw new Error("串連清單包含不存在或不適用的來源。");
      assetsById.set(assetId, asset);
    }
    const assets = request.orderedAssetIds.map((assetId) => assetsById.get(assetId)!);
    const sourceStatMatchesManifest = new Map<string, boolean>();
    const observedSourceVersions = new Map<string, FileVersion>();
    await Promise.all(
      [...assetsById.values()].map(async (asset) => {
        const observed = await stat(asset.sourcePath);
        const observedVersion = fileVersion(observed);
        observedSourceVersions.set(asset.id, observedVersion);
        sourceStatMatchesManifest.set(
          asset.id,
          observed.isFile() &&
            observed.size === asset.sizeBytes &&
            observed.mtime.toISOString() === asset.fileModifiedAt &&
            (!asset.sourceFileVersion || sameFileVersion(asset.sourceFileVersion, observedVersion)),
        );
      }),
    );
    if ([...sourceStatMatchesManifest.values()].some((matches) => !matches))
      throw new Error("轉檔預檢期間來源檔案已變更，請重新整理素材後再試。");
    const unread = assets.find(
      (asset) => asset.metadataState !== "READY" || (asset.kind === "VIDEO" && !asset.mediaInfo?.durationMs),
    );
    if (unread)
      throw new Error(
        `「${unread.fileName}」無法輸出：${unread.metadataError ?? "無法取得有效的媒體資訊，請先確認格式是否受支援。"}`,
      );
    // Every project source (including excluded ones) and BGM file is protected, by file identity.
    await assertOutputPathNotProtected(outputPath, protectedProjectPaths(project), { failClosed: true });
    const preserveNativeAsset = audioProcessing.mode === "PRESERVE_MULTICHANNEL" ? assets[0] : undefined;
    if (audioProcessing.mode === "PRESERVE_MULTICHANNEL") {
      if (
        purpose !== "CLIP" ||
        assets.length !== 1 ||
        preserveNativeAsset?.kind !== "VIDEO" ||
        (preserveNativeAsset.mediaInfo?.audioChannels ?? 0) <= 2 ||
        !preserveNativeAsset.mediaInfo?.audioChannelLayout
      ) {
        throw new Error(
          "「保持原始多聲道」目前只適用於單支原生多聲道影片的時間段輸出；多片段、轉場或混合配樂請改用 Original Stereo 或 Virtual Surround 5.1，避免破壞真正的原生多聲道。",
        );
      }
    }

    if ((purpose === "INTRO" || purpose === "CLIP") && request.clipSelections?.length !== assets.length) {
      throw new Error("Intro 片段範圍與來源順序不一致。");
    }
    const inputs: ConcatInput[] = assets.map((asset, index) => {
      const isIntroClip =
        purpose === "INTRO" ||
        (purpose === "SHORTS" && request.shortsSource !== "MAIN") ||
        (purpose === "CONCAT" && Boolean(request.prependIntro) && index < outputIntroSegments.length);
      const selectedColorPreset = colorPreset(project.colorSettings.introPresetId);
      const applyColor =
        isIntroClip || ((purpose === "CONCAT" || purpose === "CLIP") && project.colorSettings.applyToMain);
      const fullDurationMs =
        asset.kind === "IMAGE"
          ? isIntroClip
            ? MAX_IMAGE_DURATION_MS
            : imageDurationMs(asset)
          : asset.mediaInfo!.durationMs!;
      const introRange =
        purpose === "SHORTS"
          ? request.shortsSource === "MAIN"
            ? shortsMainSelections[index]
            : shortsIntroSegments[index]
          : request.clipSelections?.[index];
      const requestedRange = introRange ?? asset.previewRange;
      if (introRange?.assetId !== asset.id) {
        throw new Error("片段範圍與來源影片不一致。");
      }
      const startMs = Math.round(requestedRange?.inMs ?? 0);
      const outMs = Math.round(requestedRange?.outMs ?? fullDurationMs);
      const invalidImageRange =
        asset.kind === "IMAGE" &&
        (isIntroClip
          ? startMs !== 0 || outMs - startMs < MIN_IMAGE_DURATION_MS || outMs - startMs > MAX_IMAGE_DURATION_MS
          : startMs !== 0 || outMs !== fullDurationMs);
      if (startMs < 0 || outMs > fullDurationMs + 50 || outMs - startMs < 100 || invalidImageRange) {
        throw new Error(`「${asset.fileName}」的片段時間超出素材範圍。`);
      }
      return {
        sourcePath: asset.sourcePath,
        sourceVideoCodec: asset.mediaInfo?.videoCodec,
        sourceRenderIdentity: {
          sizeBytes: asset.sizeBytes,
          modifiedAt: asset.fileModifiedAt,
          durationMs: asset.mediaInfo?.durationMs,
          videoCodec: asset.mediaInfo?.videoCodec,
          width: asset.mediaInfo?.width,
          height: asset.mediaInfo?.height,
          frameRate: asset.mediaInfo?.frameRate,
          rotationDegrees: asset.mediaInfo?.rotationDegrees,
          audioCodec: asset.mediaInfo?.audioCodec,
          audioSampleRate: asset.mediaInfo?.audioSampleRate,
          audioChannels: asset.mediaInfo?.audioChannels,
          audioChannelLayout: asset.mediaInfo?.audioChannelLayout,
        },
        observedSourceVersion: observedSourceVersions.get(asset.id),
        assetId: asset.id,
        startMs,
        durationMs: outMs - startMs,
        hasAudio: asset.kind === "VIDEO" && Boolean(asset.mediaInfo?.audioCodec),
        isImage: asset.kind === "IMAGE",
        isPortrait: asset.mediaInfo?.isPortrait,
        orientationRotationDegrees: asset.mediaInfo?.rotationDegrees,
        // All photo SFX is now represented by the canonical post-audio plan.
        photoSoundEnabled: false,
        ...(isIntroClip
          ? {
              insertionAudioInstanceId: (purpose === "SHORTS" ? shortsIntroSegments : outputIntroSegments)[index]?.id,
              insertionAudioScope: "INTRO" as const,
            }
          : introRange?.mediaInsertionId
            ? { insertionAudioInstanceId: introRange.mediaInsertionId, insertionAudioScope: "MAIN" as const }
            : {}),
        volumeSegments: asset.volumeSegments ?? [],
        zoomSegments: asset.zoomSegments ?? [],
        ...(request.shortsFraming ? { shortsFraming: request.shortsFraming } : {}),
        colorFilters: applyColor ? [...selectedColorPreset.ffmpegFilters] : [],
      };
    });
    if (mainStartCard) {
      const firstMainInput = inputs[outputIntroSegments.length];
      if (!firstMainInput) throw new Error("找不到正片開場素材，無法建立正片開始提示頁。");
      const selectedIntroIndex = mainStartCard.backgroundIntroSegmentId
        ? outputIntroSegments.findIndex((segment) => segment.id === mainStartCard.backgroundIntroSegmentId)
        : -1;
      if (mainStartCard.backgroundIntroSegmentId && selectedIntroIndex < 0) {
        throw new Error("指定的提示頁背景已不在目前片頭清單，請重新選擇。");
      }
      const backgroundInput = selectedIntroIndex >= 0 ? inputs[selectedIntroIndex] : firstMainInput;
      const backgroundSourceDurationMs = backgroundInput.durationMs;
      inputs.splice(outputIntroSegments.length, 0, {
        ...backgroundInput,
        durationMs: mainStartCard.durationSeconds * 1000,
        hasAudio: false,
        photoSoundEnabled: false,
        photoSoundInputIndex: undefined,
        volumeSegments: [],
        zoomSegments: [],
        mainStartCard: {
          ...mainStartCard,
          sourceDurationMs: backgroundSourceDurationMs,
          assFilePath: startCardAssPath,
          assText: startCardText,
        },
      });
    }
    const currentProject = project;
    const plannedAudio = buildInsertionAudioPlan(currentProject, {
      purpose,
      transitionSeconds: request.transitionSeconds,
      prependIntro: request.prependIntro,
      mainStartCard,
      shortsSource: request.shortsSource,
      clipSelections: request.clipSelections,
      includeBgm: request.includeBgm,
      shortsBgm: validateShortsBgm(request, currentProject),
    });
    // One sound for the whole render, also when the user chooses another one meanwhile.
    const photoSound = "photoSound" in options ? options.photoSound : await this.photoSound?.find();
    const photoShutterCount = plannedAudio.sfxEvents.filter((event) => event.source === "PACKAGED_SHUTTER").length;
    // Without any sound file the film is still made; the result says how many photos stayed silent.
    const insertionAudioPlan = photoSound
      ? plannedAudio
      : {
          ...plannedAudio,
          sfxEvents: plannedAudio.sfxEvents.filter((event) => event.source !== "PACKAGED_SHUTTER"),
        };
    let shutterInputIndex = inputs.length;
    for (const input of inputs) {
      if (input.photoSoundEnabled) input.photoSoundInputIndex = shutterInputIndex++;
    }
    // The keys identify the original photo, and say so when FFmpeg has to read a copy instead.
    const readablePaths = new Map<ConcatInput, string>();
    delete request.photoCopyVersion;
    delete request.startCardText;
    if (startCardText) request.startCardText = createHash("sha256").update(startCardText).digest("hex");
    for (const input of inputs) {
      if (!input.isImage) continue;
      const readable = await this.sources.readablePath(assetsById.get(input.assetId!)!, signal);
      if (readable === input.sourcePath) continue;
      readablePaths.set(input, readable);
      input.photoCopyVersion = request.photoCopyVersion = DECODED_COPY_VERSION;
    }
    inputs.forEach((input, index) => {
      const {
        mainStartCard: card,
        sourcePath: _artifactLocation,
        assetId: _pathDerivedAssetId,
        observedSourceVersion: _sourceVersion,
        ...stableInput
      } = input;
      input.checkpointKey = checkpointKey({
        index,
        ...stableInput,
        ...(card
          ? {
              mainStartCard: {
                durationSeconds: card.durationSeconds,
                text: card.assText,
                overlayOpacityPercent: card.overlayOpacityPercent,
                transitionStyle: card.transitionStyle,
                sourceDurationMs: card.sourceDurationMs,
              },
            }
          : {}),
      });
    });
    for (const [input, readable] of readablePaths) input.sourcePath = readable;
    const colorSpaces = await this.colorSpaces([...assetsById.values()], signal);
    for (const input of inputs) input.colorSpace = colorSpaces.get(input.assetId!);
    const requestedBgmScopes = validateBgmScopeSelection(request.bgmScopes);
    const bgmScopesApplied: BgmScopeSelection =
      purpose === "CLIP" || request.includeBgm === false
        ? { intro: false, main: false }
        : purpose === "INTRO"
          ? { intro: requestedBgmScopes.intro, main: false }
          : purpose === "SHORTS"
            ? request.shortsSource === "MAIN"
              ? { intro: false, main: requestedBgmScopes.main }
              : { intro: requestedBgmScopes.intro, main: false }
            : request.prependIntro
              ? requestedBgmScopes
              : { intro: false, main: requestedBgmScopes.main };
    const inputStartTimesMs = concatInputStartTimesMs(inputs, request.transitionSeconds);
    const mainStartCardIndex = mainStartCard ? outputIntroSegments.length : -1;
    const bgmBoundaries =
      mainStartCardIndex >= 0
        ? {
            introEndMs: inputStartTimesMs[mainStartCardIndex],
            mainStartMs: inputStartTimesMs[mainStartCardIndex + 1],
          }
        : undefined;
    // Shorts are a reordered subset, so the BGM page's Main-timeline placement is
    // meaningless for them: page tracks never apply (a chosen Shorts track arrives
    // through the insertion-audio plan as one continuous range instead).
    const bgmTracks =
      purpose === "SHORTS" ? [] : selectBgmTracksForScopes(currentProject.bgmTracks, bgmScopesApplied, bgmBoundaries);
    // v0.60 uses the literal first BGM-page item. For videos with an audio
    // stream, analyze the exact selected source range instead of assuming the
    // track is audible. Photos and the generated start card are ignored.
    const dubSourceTrack = currentProject.bgmTracks[0];
    const autoDubTracks: BgmRenderInput[] = [];
    const audibleBgmCoverage = [
      ...bgmTracks.map((track) => ({ startMs: track.timelineInMs, endMs: track.timelineOutMs })),
      ...insertionAudioPlan.items
        .filter((item) => item.bgmEnabled)
        .map((item) => ({ startMs: item.timelineStartMs, endMs: item.timelineEndMs })),
    ];
    // Auto-dub only ever fills Main clips (Intro items are insertion instances),
    // so it follows the Main BGM scope switch like the BGM page tracks do.
    if (
      request.includeBgm !== false &&
      bgmScopesApplied.main &&
      (purpose === "CONCAT" || purpose === "INTRO") &&
      dubSourceTrack?.resolutionStatus !== "NEEDS_LOCAL_FILE" &&
      dubSourceTrack?.sourcePath
    ) {
      await Promise.all(
        inputs.map(async (input) => {
          if (input.mainStartCard || input.isImage || input.insertionAudioInstanceId) return;
          const asset = assets.find((item) => item.id === input.assetId);
          if (!asset || asset.kind !== "VIDEO" || asset.dubWithBgm === false) return;
          input.detectedSilent = await this.silenceDetector.isSilent(
            asset,
            input.startMs ?? 0,
            input.durationMs,
            signal,
          );
        }),
      );
      inputs.forEach((input, index) => {
        if (input.mainStartCard || input.isImage || input.insertionAudioInstanceId || !input.detectedSilent) return;
        const asset = assets.find((item) => item.id === input.assetId);
        if (!asset || asset.kind !== "VIDEO" || asset.dubWithBgm === false) return;
        const spanMs = Math.max(0, Math.round(input.durationMs));
        const startMs = Math.round(inputStartTimesMs[index] ?? 0);
        const canonicalItem = insertionAudioPlan.items.find(
          (item) => item.scope === "MAIN" && item.assetId === asset.id && item.timelineStartMs === startMs,
        );
        if (canonicalItem?.gates.bgm === false) return;
        const sourceSpanMs = Math.max(
          1,
          dubSourceTrack.sourceOutMs - dubSourceTrack.sourceInMs || dubSourceTrack.durationMs,
        );
        // Never stack a second copy of the music under audible BGM: only the
        // parts of the silent clip that no page track or enabled insertion BGM
        // covers are dubbed.
        for (const gap of uncoveredIntervals(
          { startMs, endMs: startMs + spanMs },
          audibleBgmCoverage,
          AUTO_DUB_MINIMUM_GAP_MS,
        )) {
          const gapMs = gap.endMs - gap.startMs;
          autoDubTracks.push({
            ...dubSourceTrack,
            id: randomUUID(),
            timelineInMs: gap.startMs,
            timelineOutMs: gap.endMs,
            sourceInMs: dubSourceTrack.sourceInMs,
            sourceOutMs: dubSourceTrack.sourceOutMs,
            loop: gapMs > sourceSpanMs,
            sourceSpanMs,
            loopCrossfadeMs: 120,
          });
        }
      });
    }
    const insertionBgmTracks: BgmRenderInput[] =
      request.includeBgm === false
        ? []
        : insertionAudioPlan.bgmRanges.map((range) => {
            const track = currentProject.bgmTracks.find((candidate) => candidate.id === range.bgmTrackId)!;
            return {
              ...track,
              id: range.id,
              timelineInMs: range.timelineStartMs,
              timelineOutMs: range.timelineEndMs,
              sourceInMs: range.sourceInMs,
              sourceOutMs: range.sourceInMs + range.sourceSpanMs,
              volumePercent: range.volumePercent,
              fadeInMs: range.fadeInMs,
              fadeOutMs: range.fadeOutMs,
              loop: range.usesLoop,
              sourceSpanMs: range.sourceSpanMs,
              insertionRangeId: range.id,
              loopCrossfadeMs: range.loopCrossfadeMs,
              loopStrategy: range.loopStrategy,
            };
          });
    // Every optional music/SFX layer stays out of the reusable picture/source-audio
    // master. Track-gate changes therefore only rerun the post-audio pass.
    const postBgmTracks = [...bgmTracks, ...autoDubTracks];
    for (const track of [...postBgmTracks, ...insertionBgmTracks]) {
      if (track.resolutionStatus === "NEEDS_LOCAL_FILE" || !track.sourcePath) {
        throw new Error(`配樂「${track.fileName}」還沒有可用的本機 MP3，已阻擋輸出。請到配樂頁指定檔案。`);
      }
      try {
        if (!(await stat(track.sourcePath)).isFile()) throw new Error();
      } catch {
        throw new Error(`配樂「${track.fileName}」不存在或離線，已阻擋輸出。`);
      }
      await assertOutputPathNotProtected(outputPath, [{ label: `配樂「${track.fileName}」`, path: track.sourcePath }], {
        failClosed: true,
      });
    }
    const sourceAudioVolumePercent = currentProject.sourceAudioVolumePercent ?? DEFAULT_SOURCE_AUDIO_VOLUME_PERCENT;
    const requestedProtection = validateAudioProtectionOptions(request.audioProtection);
    // Native multichannel output copies the source sound, so voices lowered by the model would be thrown away.
    const audioProtection = preserveNativeAsset
      ? { ...requestedProtection, aiVoiceSeparation: undefined }
      : requestedProtection;
    // Say so before the picture is rendered for hours.
    if (usesAiVoice(audioProtection) && this.voiceSeparation) await this.voiceSeparation.assertReady();
    const basePlan = buildConcatFilterGraph(
      inputs,
      request.transitionSeconds,
      request.resolution,
      [],
      sourceAudioVolumePercent,
      purpose === "SHORTS",
      audioProtection,
    );
    const activePostBgmTracks = postBgmTracks.filter((track) => track.timelineInMs < basePlan.expectedDurationMs);
    onProgress({
      phase: "PREPARING",
      percent: 0,
      outTimeMs: 0,
      expectedDurationMs: basePlan.expectedDurationMs,
    });

    let partialPath = "";
    let filterScriptPath = "";
    let reducedVoiceFiles: string[] = [];
    let audioPartialPath = "";
    let audioFilterScriptPath = "";
    const existing = await this.checkpoints.load(currentProject.id);
    const existingHoldsSamePicture = Boolean(existing && checkpointHoldsSamePicture(currentProject, request, existing));
    const runtimePolicy = runtimePolicyFor(request, inputs.length);
    // Segments are keyed by how clips were grouped. Keep the grouping of the unfinished job, or a different
    // amount of free RAM would make every finished segment unusable.
    const storedStageInputs = existing?.request.runtimePolicy?.maxVisualInputsPerStage;
    if (
      existingHoldsSamePicture &&
      storedStageInputs &&
      existing!.segments.some((segment) => segment.status === "COMPLETED")
    )
      runtimePolicy.maxVisualInputsPerStage = Math.max(3, Math.min(16, Math.floor(storedStageInputs)));
    request.runtimePolicy = runtimePolicy;
    const segmentedActive = inputs.length > runtimePolicy.maxVisualInputsPerStage;
    // Not written back to the request: the choice of renderer is not picture content, so either one may reuse
    // the other's finished picture master.
    const singlePassRequested =
      request.segmentedSinglePass ?? (segmentedActive && process.env.SCENERYWALKER_SEGMENTED_RENDER !== "0");
    const singlePassActive =
      singlePassRequested &&
      segmentedSinglePassEligible(inputs, request.transitionSeconds, runtimePolicy.maxVisualInputsPerStage) &&
      // An unfinished job started by the intermediate-tree render continues that way, or its segments are wasted.
      !(existing?.segments ?? []).some(
        (segment) =>
          segment.level !== SINGLE_PASS_SEGMENT_LEVEL &&
          !hasOutdatedSound(segment, validateAudioProtectionOptions(request.audioProtection)) &&
          (segment.status === "COMPLETED" || segment.status === "RELEASED") &&
          (existingHoldsSamePicture || Boolean(request.resumeCheckpointId)),
      );
    const lowMemoryActive = request.lowMemorySegmented === true && segmentedActive;
    const signature = renderRequestSignature(currentProject.id, currentProject.updatedAt, request);
    let pictureBaseSignature = pictureBaseRenderSignature(currentProject, request);
    let finalAudioSignature = finalInsertionAudioSignature(
      pictureBaseSignature,
      insertionAudioPlan,
      request,
      activePostBgmTracks,
      photoSound,
    );
    let checkpoint: RenderCheckpointRecord | undefined;
    let resumeRequiresSegmentValidation = false;
    let resumeStoredPictureSignature: string | undefined;
    let resumeStoredProjectUpdatedAt: string | undefined;
    if (request.resumeCheckpointId) {
      checkpoint = existing;
      if (!checkpoint || checkpoint.checkpointId !== request.resumeCheckpointId)
        throw new Error("續轉 checkpoint 已不存在，請重新開始轉檔。");
      resumeStoredPictureSignature = checkpoint.pictureBaseSignature;
      resumeStoredProjectUpdatedAt = checkpoint.projectUpdatedAt;
      const originalSignatureMatches = checkpoint.pictureBaseSignature
        ? checkpoint.pictureBaseSignature === pictureBaseSignature
        : checkpoint.signature === signature && checkpoint.projectUpdatedAt === currentProject.updatedAt;
      resumeRequiresSegmentValidation = !originalSignatureMatches && !existingHoldsSamePicture;
      if (checkpoint.pictureBaseSignature && !resumeRequiresSegmentValidation) {
        // Keep the verified legacy base-master key. Re-keying would discard a
        // reusable picture master and could re-encode many hours of video.
        pictureBaseSignature = checkpoint.pictureBaseSignature;
        finalAudioSignature = finalInsertionAudioSignature(
          pictureBaseSignature,
          insertionAudioPlan,
          request,
          activePostBgmTracks,
          photoSound,
        );
      }
    } else if (existing) {
      if (!existingHoldsSamePicture) {
        // Never delete a pre-v0.82 recovery checkpoint merely because a broad
        // legacy hash changed. A new v0.82 record is written beside it; only a
        // v0.82-owned superseded job may be cleaned through the normal path.
        if (existing.checkpointProducer === "v0.82")
          await this.checkpoints.discard(currentProject.id, existing.checkpointId);
        checkpoint = await this.checkpoints.create(
          currentProject.id,
          currentProject.updatedAt,
          signature,
          runtimePolicy.mode,
          outputPath,
          request,
          request.renderTemporaryFolder,
        );
      } else {
        // An implicit resume of a matching job must also go through the
        // copy-on-write migration path. Never write changes into legacy state.
        checkpoint =
          existing.checkpointProducer === "v0.82"
            ? existing
            : await this.checkpoints.importResumeRecoveryCopy(currentProject.id, existing.checkpointId);
        if (!checkpoint) throw new Error("無法建立舊版續轉副本，原始 checkpoint 保持不變。");
        if (existing.pictureBaseSignature) {
          pictureBaseSignature = existing.pictureBaseSignature;
          finalAudioSignature = finalInsertionAudioSignature(
            pictureBaseSignature,
            insertionAudioPlan,
            request,
            activePostBgmTracks,
            photoSound,
          );
        }
      }
    } else {
      checkpoint = await this.checkpoints.create(
        currentProject.id,
        currentProject.updatedAt,
        signature,
        runtimePolicy.mode,
        outputPath,
        request,
        request.renderTemporaryFolder,
      );
    }
    checkpoint.signature = signature;
    checkpoint.pictureBaseSignature = pictureBaseSignature;
    checkpoint.finalAudioSignature = finalAudioSignature;
    checkpoint.projectUpdatedAt = currentProject.updatedAt;
    checkpoint.outputPath = outputPath;
    checkpoint.allowOverwrite = allowOverwrite;
    checkpoint.request = { ...structuredClone(request), outputToken: "persisted-checkpoint" };
    if (request.tempLocations?.length) {
      // Keep historical authorized parents for safe cleanup of old work roots,
      // while only the latest request locations participate in new-job routing.
      const historical = checkpoint.tempLocations ?? [];
      checkpoint.tempLocations = [...historical];
      for (const location of request.tempLocations) {
        if (
          !checkpoint.tempLocations.some(
            (item) => path.resolve(item.path).toLowerCase() === path.resolve(location.path).toLowerCase(),
          )
        )
          checkpoint.tempLocations.push(structuredClone(location));
      }
    }
    checkpoint.mode = runtimePolicy.mode;
    checkpoint.concatStatus = "PENDING";
    checkpoint.lastError = undefined;
    if (resumeRequiresSegmentValidation) {
      // Legacy checkpoints did not persist a canonical project snapshot, so a
      // whole-project hash mismatch cannot identify video/timeline/base-audio
      // independently. Continue only through deterministic segment-key +
      // ffprobe/size/hash validation. An old base master is deliberately not
      // re-keyed or reused without a proven picture match.
      await this.checkpoints.appendDiagnostic(checkpoint, {
        event: "RESUME_PROJECT_HASH_UNKNOWN_SELECTIVE_VALIDATION",
        storedPictureBaseSignature: resumeStoredPictureSignature,
        currentPictureBaseSignature: pictureBaseSignature,
        storedProjectUpdatedAt: resumeStoredProjectUpdatedAt,
        currentProjectUpdatedAt: currentProject.updatedAt,
        decision: "VALIDATE_AND_REUSE_MATCHING_SEGMENTS",
      });
    }
    // The primary may have been unplugged since the previous run. Re-anchor
    // only future work on the first currently writable location; completed
    // E:/C: segment paths, old checkpoint media and recovery source stay put.
    const writableConfigs = request.tempLocations?.length ? request.tempLocations : (checkpoint.tempLocations ?? []);
    if (writableConfigs.length) {
      const writableStatuses = await probeRenderTempLocations(writableConfigs);
      const writableRoot = selectRenderTempForNextJob(
        writableStatuses.map((status) => ({
          config: status,
          freeBytes: status.freeBytes,
          capacityBytes: status.capacityBytes,
          committedBytes: status.committedBytes,
          writable: status.unavailableReason !== "UNWRITABLE",
        })),
        1,
        request.tempLocationSelection ?? "AUTO",
      );
      if (writableRoot) await this.checkpoints.switchWorkRootForFutureJobs(checkpoint, writableRoot.path);
    }
    const legacyEstimatedPeakDiskBytes = Math.max(
      request.estimatedPeakDiskBytes ?? 0,
      (runtimePolicy.estimatedWorkingBytesPerJob ?? 0) *
        Math.max(1, Math.ceil(inputs.length / runtimePolicy.maxVisualInputsPerStage)),
      request.estimatedFinalOutputBytes ?? 0,
    );
    const migrationSegments = checkpoint.recoveryMigration
      ? checkpoint.segments.filter((segment) => segment.status === "COMPLETED")
      : [];
    const validatedExternalSegmentBytes =
      checkpoint.recoveryMigration?.validatedExternalSegmentBytes ??
      migrationSegments.reduce((sum, segment) => sum + Math.max(0, segment.sizeBytes ?? 0), 0);
    const validatedExternalSegmentDurationMs =
      checkpoint.recoveryMigration?.validatedExternalSegmentDurationMs ??
      migrationSegments.reduce((sum, segment) => sum + Math.max(0, segment.durationMs), 0);
    const recoveryDiskEstimate = checkpoint.recoveryMigration
      ? estimateResumeAdditionalPeak({
          legacyPeakBytes: legacyEstimatedPeakDiskBytes,
          validatedExternalSegmentBytes,
          validatedExternalSegmentDurationMs,
          expectedDurationMs: basePlan.expectedDurationMs,
          estimatedFinalOutputBytes: request.estimatedFinalOutputBytes ?? 0,
        })
      : undefined;
    const estimatedPeakDiskBytes = recoveryDiskEstimate?.peakAdditionalBytes ?? legacyEstimatedPeakDiskBytes;
    const diskMonitor = new RenderDiskMonitor({
      tempRoot: checkpoint.workRoot,
      outputPath,
      tempLocations: checkpoint.request.tempLocations ?? checkpoint.tempLocations,
      estimatedRemainingWriteBytes: ({ renderTempBytes, finalOutputBytes }) =>
        remainingAdditionalWriteBytes(estimatedPeakDiskBytes, {
          newWorkRootBytes: renderTempBytes,
          completedBaseMasterBytes:
            checkpoint.audioMaster?.status === "COMPLETED" &&
            checkpoint.audioMaster.sizeBytes &&
            existsSync(checkpoint.audioMaster.outputPath)
              ? checkpoint.audioMaster.sizeBytes
              : 0,
          finalOutputBytes,
        }),
      // A recovery final stream-copies the quality-mode picture master. Its
      // output is therefore at least the estimated base size, not the much
      // smaller delivery-bitrate estimate (42.6 GB in the v0.80 incident).
      estimatedFinalOutputBytes: recoveryDiskEstimate?.finalVideoBytes ?? request.estimatedFinalOutputBytes,
      diagnosticPath: checkpoint.diagnosticLogPath,
    });
    const allocateStageRoot = async (stageId: string, estimatedBytes: number) => {
      const configs = checkpoint!.request.tempLocations?.length
        ? checkpoint!.request.tempLocations
        : checkpoint!.tempLocations?.length
          ? checkpoint!.tempLocations
          : [
              {
                id: "primary",
                path: path.dirname(checkpoint!.workRoot),
                role: "PRIMARY" as const,
                enabled: true,
                allowFallback: true,
              },
            ];
      const statuses = await probeRenderTempLocations(configs);
      const selected = selectRenderTempForNextJob(
        statuses.map((status) => ({
          config: status,
          freeBytes: status.freeBytes,
          capacityBytes: status.capacityBytes,
          committedBytes: status.committedBytes,
          writable: status.unavailableReason !== "UNWRITABLE",
        })),
        estimatedBytes,
        checkpoint!.request.tempLocationSelection ?? "AUTO",
      );
      if (!selected) {
        const snapshot = await diskMonitor.snapshot(`BEFORE_${stageId.toUpperCase()}_ASSIGNMENT`, stageId);
        throw new DiskSpacePauseError(
          `沒有任何 Render TEMP 磁碟可在保留安全空間後容納 ${stageId}；未啟動 FFmpeg。`,
          snapshot,
        );
      }
      const root =
        path.resolve(selected.path) === path.resolve(path.dirname(checkpoint!.workRoot))
          ? checkpoint!.workRoot
          : path.join(selected.path, path.basename(checkpoint!.workRoot));
      await mkdir(root, { recursive: true });
      checkpoint!.ownedWorkRoots ??= [checkpoint!.workRoot];
      if (!checkpoint!.ownedWorkRoots.some((item) => path.resolve(item) === path.resolve(root))) {
        checkpoint!.ownedWorkRoots.push(root);
      }
      return { ...selected, root };
    };
    const estimatedBaseStageBytes =
      recoveryDiskEstimate?.baseMasterBytes ??
      Math.max(request.estimatedFinalOutputBytes ?? 0, runtimePolicy.estimatedWorkingBytesPerJob ?? 0);
    const persistentBase = await this.checkpoints.loadVideoBaseMaster(
      currentProject.id,
      baseMasterKey(pictureBaseSignature, audioProtection),
    );
    if (pictureBaseStageRequired(persistentBase)) {
      // A master that cannot be reused must not count as finished in the disk estimate.
      checkpoint.audioMaster = undefined;
      const baseStageLocation = await allocateStageRoot("base-master", estimatedBaseStageBytes);
      partialPath = path.join(baseStageLocation.root, `.${parsed.name}.${renderId}.base.partial.mkv`);
      filterScriptPath = path.join(baseStageLocation.root, `.${parsed.name}.${renderId}.filtergraph.txt`);
      await diskMonitor.reserveTempJob(
        "base-master",
        baseStageLocation.locationId,
        partialPath,
        estimatedBaseStageBytes,
      );
      checkpoint.stagePaths = {
        ...checkpoint.stagePaths,
        basePartialPath: partialPath,
        baseFilterScriptPath: filterScriptPath,
      };
    }
    await this.checkpoints.save(checkpoint);
    await this.checkpoints.appendDiagnostic(checkpoint, {
      event: request.resumeCheckpointId || existing ? "RESUME_STARTED" : "RENDER_STARTED",
      mode: runtimePolicy.mode,
      policy: runtimePolicy,
      inputCount: inputs.length,
      outputPath,
      pictureBaseSignature,
      finalAudioSignature,
      renderTemporaryFolder: request.renderTemporaryFolder,
      estimatedPeakDiskBytes,
      ...(recoveryDiskEstimate
        ? {
            recoveryDiskEstimate,
            validatedExternalSegmentBytes,
            validatedExternalSegmentDurationMs,
            externalSegmentsAlreadyReflectedInFreeSpace: true,
          }
        : {}),
    });
    const elapsedTracker = new RenderElapsedTracker(this.checkpoints, renderId, checkpoint);
    let latestTimedProgress: ConcatRenderProgress = {
      phase: "PREPARING",
      percent: 0,
      outTimeMs: 0,
      expectedDurationMs: basePlan.expectedDurationMs,
    };
    const emitProgress = (progress: ConcatRenderProgress) => {
      latestTimedProgress = progress;
      onProgress(elapsedTracker.decorate(progress));
    };
    const assertDiskBoundary = async (stage: string, currentSegment: string) => {
      try {
        const disk = await diskMonitor.assertSafeBoundary(stage, currentSegment);
        checkpoint!.diskState = {
          status: "RUNNING",
          lastSnapshot: disk,
          requiredAdditionalBytes: disk.requiredAdditionalBytes,
          completedSegmentCount: checkpoint!.segments.filter((item) => item.status === "COMPLETED").length,
          resumable: true,
        };
        await this.checkpoints.save(checkpoint!);
        return disk;
      } catch (error) {
        if (!(error instanceof DiskSpacePauseError)) throw error;
        checkpoint!.concatStatus = "PAUSED_DISK_SPACE";
        checkpoint!.lastError = error.message;
        checkpoint!.diskState = {
          status: "PAUSED_DISK_SPACE",
          lastSnapshot: error.snapshot,
          failedPath: error.failedPath,
          requiredAdditionalBytes: error.snapshot.requiredAdditionalBytes,
          completedSegmentCount: checkpoint!.segments.filter((item) => item.status === "COMPLETED").length,
          resumable: true,
        };
        await this.checkpoints.save(checkpoint!);
        emitProgress({
          phase: "PAUSED_DISK_SPACE",
          percent: latestTimedProgress.percent,
          outTimeMs: latestTimedProgress.outTimeMs,
          expectedDurationMs: basePlan.expectedDurationMs,
          currentSegment: error.message,
          diskStatus: error.snapshot,
          timingStatus: "PAUSED_DISK_SPACE",
        });
        throw error;
      }
    };
    let subtitleCleanup: (() => Promise<void>) | undefined;
    let subtitleAssPath: string | undefined;
    let subtitleBurnedLanguages: SubtitleRenderLanguage[] | undefined;
    let subtitleTranslationProviders: SubtitleTranslationProvider[] | undefined;
    if (request.subtitleBurnIn?.enabled) {
      if (purpose !== "CONCAT" && purpose !== "INTRO" && purpose !== "SHORTS")
        throw new Error("字幕嵌入只適用於正片、片頭或 Shorts 輸出。");
      if (!this.subtitleTranslation || !this.subtitleCacheRoot)
        throw new Error("字幕翻譯與嵌入服務尚未初始化，已阻擋輸出。");
      const subtitleOptions = validateSubtitleBurnInOptions(request.subtitleBurnIn);
      const subtitleOutputScope =
        purpose === "INTRO" || (purpose === "SHORTS" && request.shortsSource !== "MAIN")
          ? "INTRO"
          : purpose === "CONCAT" && request.prependIntro
            ? "MAIN_WITH_INTRO"
            : "MAIN";
      const confirmedCues = project.subtitleCues.filter(
        (cue) =>
          (cue.reviewStatus ?? "CONFIRMED") === "CONFIRMED" &&
          ((cue.timelineScope ?? "MAIN") === "INTRO"
            ? subtitleOutputScope !== "MAIN"
            : subtitleOutputScope !== "INTRO"),
      );
      if (!confirmedCues.length)
        throw new Error(`沒有已確認的${purpose === "INTRO" ? "片頭" : "正片"}字幕可嵌入影片。`);
      onProgress({
        phase: "TRANSLATING_SUBTITLES",
        percent: 0,
        outTimeMs: 0,
        expectedDurationMs: basePlan.expectedDurationMs,
      });
      const translated = await this.subtitleTranslation.translate(
        confirmedCues,
        subtitleOptions.tracks.map((track) => track.language),
        signal,
      );
      const introClipCount =
        subtitleOutputScope === "INTRO"
          ? (request.clipSelections?.length ?? 0)
          : request.prependIntro
            ? outputIntroSegments.length
            : 0;
      const ass = buildSubtitleAss(
        project,
        request.clipSelections ?? [],
        introClipCount,
        request.transitionSeconds,
        request.resolution,
        subtitleOptions,
        translated,
        mainStartCard,
        subtitleOutputScope,
        Boolean(request.shortsPortrait),
      );
      if (!ass.eventCount)
        throw new Error(`已確認字幕未落在目前${purpose === "INTRO" ? "片頭" : "正片"}時間線內，無法嵌入影片。`);
      const temporaryAss = await writeSubtitleAss(this.subtitleCacheRoot, ass.content);
      subtitleCleanup = temporaryAss.cleanup;
      subtitleAssPath = temporaryAss.path;
      subtitleBurnedLanguages = ass.languages;
      subtitleTranslationProviders = translated.providers;
    }
    let lowMemoryStageCount = 1;
    let singlePassSegmentCount: number | undefined;
    let resumedSegmentCount = 0;
    let preserveBasePartial = false;
    let preserveAudioPartial = false;
    const activeFfmpegPids = new Set<number>();

    try {
      await rm(partialPath, { force: true });
      await rm(filterScriptPath, { force: true });
      await rm(audioPartialPath, { force: true });
      await rm(audioFilterScriptPath, { force: true });
      if (startCardAssPath) await writeStartCardAss(startCardAssPath, startCardText);
      if (watermarkTextPaths) {
        await Promise.all([
          writeFile(watermarkTextPaths.chinese, watermarkRenderedText(watermarkSettings.chinese), {
            encoding: "utf8",
            flag: "wx",
          }),
          writeFile(watermarkTextPaths.english, watermarkRenderedText(watermarkSettings.english), {
            encoding: "utf8",
            flag: "wx",
          }),
        ]);
      }
      let baseMasterPath: string | undefined;
      let runResult: { cancelled?: boolean } | void = undefined;
      if (persistentBase) {
        baseMasterPath = persistentBase.outputPath;
        resumedSegmentCount += 1;
        emitProgress({
          phase: "FINALIZING",
          percent: 96,
          outTimeMs: basePlan.expectedDurationMs,
          expectedDurationMs: basePlan.expectedDurationMs,
          currentSegment: "重用已驗證的畫面／基礎原音 master；不重新編碼影片",
        });
      } else {
        let baseExpectedDurationMs = basePlan.expectedDurationMs;
        const overlays: string[] = [];
        if (subtitleAssPath) overlays.push(`ass=filename='${escapeFfmpegFilterPath(subtitleAssPath)}'`);
        if (watermarkActive && watermarkTextPaths) {
          const fonts = resolveWatermarkFonts();
          overlays.push(
            buildWatermarkFilterChain(watermarkSettings, basePlan.width, basePlan.height, {
              chineseTextFilePath: watermarkTextPaths.chinese,
              englishTextFilePath: watermarkTextPaths.english,
              chineseFontFilePath: fonts.chinese,
              englishFontFilePath: fonts.english,
            }),
          );
        }
        if (singlePassActive) {
          await assertDiskBoundary("BEFORE_BASE_MASTER", "畫面／基礎原音 master");
          await this.renderCommands?.waitAtSafeBoundary(signal, "畫面／基礎原音 master 尚未啟動，已在安全邊界暫停。");
          const singlePass = await this.renderSinglePassBaseMaster({
            inputs,
            transitionSeconds: request.transitionSeconds,
            resolution: request.resolution,
            portrait: purpose === "SHORTS",
            videoCodec,
            sourceAudioVolumePercent,
            audioProtection,
            overlays,
            overlayKey: checkpointKey({
              subtitles: subtitleAssPath ? await readFile(subtitleAssPath, "utf8") : null,
              watermark: watermarkActive ? watermarkSettings : null,
            }),
            outputPath: partialPath,
            expectedDurationMs: basePlan.expectedDurationMs,
            runtimePolicy,
            checkpoint,
            assertDiskBoundary,
            captureDiskSnapshot: (stage) => diskMonitor.snapshot(stage, "單次編碼分段"),
            signal,
            emitProgress,
            activeFfmpegPids,
            onFfmpegStarted: () => elapsedTracker.markFfmpegStarted(),
          });
          runResult = singlePass;
          singlePassSegmentCount = singlePass.segmentCount;
          resumedSegmentCount = singlePass.resumedSegmentCount;
        } else {
          let finalInputs = inputs;
          if (segmentedActive && checkpoint) {
            const staged = await this.buildResumableIntermediates(
              inputs,
              request.transitionSeconds,
              request.resolution,
              videoCodec,
              purpose === "SHORTS",
              sourceAudioVolumePercent,
              audioProtection,
              checkpoint,
              runtimePolicy.maxVisualInputsPerStage,
              runtimePolicy.filterComplexThreads,
              runtimePolicy.encoderThreads,
              diskMonitor,
              activeFfmpegPids,
              () => elapsedTracker.markFfmpegStarted(),
              basePlan.expectedDurationMs,
              signal,
              emitProgress,
            );
            finalInputs = staged.inputs;
            lowMemoryStageCount = staged.stageCount;
            resumedSegmentCount = staged.resumedSegmentCount;
          } else {
            const reduced = await this.withReducedVoices(
              inputs,
              audioProtection,
              filterScriptPath,
              signal,
              (currentSegment) =>
                emitProgress({
                  phase: "RENDERING",
                  percent: 0,
                  outTimeMs: 0,
                  expectedDurationMs: basePlan.expectedDurationMs,
                  currentSegment,
                }),
            );
            finalInputs = reduced.inputs;
            reducedVoiceFiles = reduced.files;
          }
          const plan = buildConcatFilterGraph(
            finalInputs,
            request.transitionSeconds,
            request.resolution,
            [],
            segmentedActive ? 100 : sourceAudioVolumePercent,
            purpose === "SHORTS",
            audioProtection,
            { inputsAreNormalized: segmentedActive, skipFinalDynamics: true },
          );
          if (Math.abs(plan.expectedDurationMs - basePlan.expectedDurationMs) > 2)
            throw new Error("分段時間線驗證失敗，已停止且不會留下不完整成品。");
          let filterGraph = plan.filterGraph;
          let videoOutputLabel = plan.videoOutputLabel;
          if (overlays.length) {
            filterGraph = `${filterGraph};[${videoOutputLabel}]${overlays.join(",")}[voverlay]`;
            videoOutputLabel = "voverlay";
          }
          const args = [
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            ...buildInputArguments(finalInputs, this.photoSoundPath, []),
            "-filter_complex_threads",
            String(runtimePolicy.filterComplexThreads),
            "-/filter_complex",
            filterScriptPath,
            "-map",
            `[${videoOutputLabel}]`,
            "-map",
            `[${plan.audioOutputLabel}]`,
            // Preserve the v0.79 quality-mode picture encode. A bounded-rate
            // 30-second QSV trial reduced source-relative SSIM without a speed
            // benefit; disk safety is handled by peak estimates and monitoring.
            ...buildVideoCodecArgs(videoCodec),
            "-threads",
            String(runtimePolicy.encoderThreads),
            "-pix_fmt",
            "yuv420p",
            "-r",
            "30000/1001",
            "-map_metadata",
            "-1",
            "-metadata:s:v:0",
            "rotate=0",
            // Lossless neutral base audio prevents an avoidable lossy generation;
            // insertion mix plus final DSP is encoded once in the post pass.
            "-c:a",
            "flac",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-shortest",
            "-progress",
            "pipe:1",
            "-nostats",
            partialPath,
          ];
          await writeFile(filterScriptPath, filterGraph, { encoding: "utf8", flag: "wx" });
          await this.checkpoints.appendDiagnostic(checkpoint, {
            event: "FFMPEG_COMMAND",
            stage: "BASE_MASTER",
            executable: this.ffmpegExecutable,
            args,
            outputPath: partialPath,
          });
          await assertDiskBoundary("BEFORE_BASE_MASTER", "畫面／基礎原音 master");
          await this.renderCommands?.waitAtSafeBoundary(signal, "畫面／基礎原音 master 尚未啟動，已在安全邊界暫停。");
          runResult = await this.ffmpegRunner(
            this.ffmpegExecutable,
            args,
            plan.expectedDurationMs,
            signal,
            segmentedActive
              ? (progress) =>
                  emitProgress({
                    ...progress,
                    percent: 70 + progress.percent * 0.25,
                    outTimeMs: Math.round(basePlan.expectedDurationMs * (0.7 + (progress.percent / 100) * 0.25)),
                    expectedDurationMs: basePlan.expectedDurationMs,
                  })
              : emitProgress,
            {
              outputPath,
              currentSegment: "畫面／基礎原音 master（不含插入 BGM/SFX）",
              workingPaths: [checkpoint.workRoot, partialPath],
              segmentIndex: checkpoint.totalSegmentCount + 1,
              segmentCount: checkpoint.totalSegmentCount + 2,
              onProcessStarted: (pid) => {
                elapsedTracker.markFfmpegStarted();
                activeFfmpegPids.add(pid);
              },
              onProcessFinished: (pid) => activeFfmpegPids.delete(pid),
              getActiveProcessIds: () => [...activeFfmpegPids],
              encoderName: encoderName(videoCodec),
              decoderName: segmentedActive ? "CPU software decode（已正規化中繼）" : "CPU software decode",
              onResourceSnapshot: async (snapshot) => {
                checkpoint.latestResources = snapshot;
                const disk = await diskMonitor.snapshot("BASE_MASTER_RUNNING", "畫面／基礎原音 master");
                snapshot.diskUsage = disk;
                checkpoint.diskState = {
                  status: "RUNNING",
                  lastSnapshot: disk,
                  requiredAdditionalBytes: disk.requiredAdditionalBytes,
                  completedSegmentCount: checkpoint.segments.filter((item) => item.status === "COMPLETED").length,
                  resumable: true,
                };
                await this.checkpoints.appendDiagnostic(checkpoint, {
                  event: "RUNTIME_RESOURCE",
                  stage: "BASE_MASTER",
                  resources: snapshot,
                });
                await this.checkpoints.save(checkpoint);
                if (disk.pressureLevel === "EMERGENCY") {
                  preserveBasePartial = true;
                  throw new DiskSpacePauseError(
                    `Base Master 寫入將超過目前可用空間，已在 FFmpeg 可關閉邊界停止並保留 partial。`,
                    disk,
                    partialPath,
                  );
                }
              },
            },
          );
          baseExpectedDurationMs = plan.expectedDurationMs;
        }
        const cancelledBase = Boolean(runResult && runResult.cancelled);
        const baseInfo = await new MediaProbe().probe(partialPath);
        if (!baseInfo.videoCodec || (baseInfo.durationMs ?? 0) < 300)
          throw new Error("畫面／基礎原音 master 驗證失敗。");
        if (!cancelledBase) {
          const saved = await this.checkpoints.saveVideoBaseMaster(
            currentProject.id,
            baseMasterKey(pictureBaseSignature, audioProtection),
            partialPath,
            baseExpectedDurationMs,
            videoCodec,
            request.resolution,
            // Keep the durable master beside (not inside) the disposable
            // checkpoint root selected for this stage. complete()/discard()
            // recursively removes owned work roots after success.
            path.dirname(path.dirname(partialPath)),
          );
          baseMasterPath = saved.outputPath;
          checkpoint.audioMaster = {
            id: "timeline-base-master",
            level: -1,
            index: -1,
            status: "COMPLETED",
            outputPath: saved.outputPath,
            durationMs: saved.durationMs,
            renderProfile: checkpoint.mode,
            codec: videoCodec,
            resolution: request.resolution,
            fps: "30000/1001",
            pixelFormat: "yuv420p",
            audioFormat: "flac/stereo/48000",
            sizeBytes: saved.sizeBytes,
            sha256: saved.sha256,
            completedAt: saved.createdAt,
          };
          await this.checkpoints.save(checkpoint);
          const releasedBytes = await this.checkpoints.releaseConsumedSegments(
            checkpoint,
            checkpoint.segments
              .filter((segment) => segment.status === "COMPLETED")
              .map((segment) => segment.outputPath),
          );
          await this.checkpoints.appendDiagnostic(checkpoint, {
            event: "VIDEO_BASE_MASTER_CHECKPOINTED",
            outputPath: saved.outputPath,
            pictureBaseSignature,
            releasedIntermediateBytes: releasedBytes,
          });
        } else {
          baseMasterPath = partialPath;
        }
      }

      const cancelled = Boolean(runResult && runResult.cancelled);
      let completedDurationMs = basePlan.expectedDurationMs;
      if (cancelled)
        completedDurationMs = (await new MediaProbe().probe(baseMasterPath!)).durationMs ?? completedDurationMs;
      let audioRemuxedWithoutVideoEncode = true;
      let expectedFinalAudioChannels: number | undefined;
      diskMonitor.releaseTempJob("base-master");
      const estimatedAudioStageBytes =
        recoveryDiskEstimate?.finalVideoBytes ??
        Math.max(request.estimatedFinalOutputBytes ?? 0, checkpoint.audioMaster?.sizeBytes ?? 0);
      const audioStageLocation = await allocateStageRoot("audio-temp", estimatedAudioStageBytes);
      audioPartialPath = path.join(audioStageLocation.root, `.${parsed.name}.${renderId}.final-audio.partial.mp4`);
      audioFilterScriptPath = path.join(audioStageLocation.root, `.${parsed.name}.${renderId}.audio.filtergraph.txt`);
      await diskMonitor.reserveTempJob(
        "audio-temp",
        audioStageLocation.locationId,
        audioPartialPath,
        estimatedAudioStageBytes,
      );
      checkpoint.stagePaths = {
        ...checkpoint.stagePaths,
        audioPartialPath,
        audioFilterScriptPath,
      };
      await this.checkpoints.save(checkpoint);
      await rm(audioPartialPath, { force: true });
      await rm(audioFilterScriptPath, { force: true });
      await assertDiskBoundary("BEFORE_FINAL_MUX", "最終音訊混音／封裝");
      await this.renderCommands?.waitAtSafeBoundary(signal, "畫面已完成，插入素材音訊後處理尚未啟動，已安全暫停。");
      if (audioProcessing.mode === "PRESERVE_MULTICHANNEL" && preserveNativeAsset) {
        if (insertionAudioPlan.bgmRanges.length || insertionAudioPlan.sfxEvents.length)
          throw new Error(
            "保持原始多聲道不可同時混入插入素材 BGM/SFX；請改用 Original Stereo 或 Virtual Surround 5.1。",
          );
        await this.renderCommands?.waitAtSafeBoundary(signal, "影片畫面已完成，原始多聲道封裝尚未啟動，已安全暫停。");
        const selection = request.clipSelections?.[0];
        const args = [
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          "-i",
          baseMasterPath!,
          "-ss",
          ffmpegNumber((selection?.inMs ?? 0) / 1000),
          "-t",
          ffmpegNumber(completedDurationMs / 1000),
          "-i",
          preserveNativeAsset.sourcePath,
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-c:v",
          "copy",
          "-c:a",
          "copy",
          "-avoid_negative_ts",
          "make_zero",
          "-movflags",
          "+faststart",
          "-shortest",
          audioPartialPath,
          ...pictureReadArguments(preserveNativeAsset.sourcePath, 1),
        ];
        await this.ffmpegRunner(
          this.ffmpegExecutable,
          args,
          basePlan.expectedDurationMs,
          cancelled ? undefined : signal,
          () => undefined,
          {
            outputPath,
            currentSegment: "保持原始多聲道並重新封裝（影像／音訊不重編）",
            workingPaths: [baseMasterPath!, audioPartialPath],
            segmentIndex: 2,
            segmentCount: 2,
            onProcessStarted: (pid) => {
              elapsedTracker.markFfmpegStarted();
              activeFfmpegPids.add(pid);
            },
            onProcessFinished: (pid) => activeFfmpegPids.delete(pid),
            getActiveProcessIds: () => [...activeFfmpegPids],
            encoderName: "video/audio stream copy",
            decoderName: "not decoded",
            onResourceSnapshot: async (snapshot) => {
              checkpoint.latestResources = snapshot;
              const disk = await diskMonitor.snapshot("AUDIO_TEMP_RUNNING", "保持原始多聲道封裝");
              snapshot.diskUsage = disk;
              checkpoint.diskState = {
                status: "RUNNING",
                lastSnapshot: disk,
                requiredAdditionalBytes: disk.requiredAdditionalBytes,
                completedSegmentCount: checkpoint.segments.filter((item) => item.status === "COMPLETED").length,
                resumable: true,
              };
              await this.checkpoints.save(checkpoint);
              if (disk.pressureLevel === "EMERGENCY") {
                preserveAudioPartial = true;
                throw new DiskSpacePauseError(
                  "Audio TEMP 所在磁碟已低於安全需求，已停止並保留 partial。",
                  disk,
                  audioPartialPath,
                );
              }
            },
          },
        );
        expectedFinalAudioChannels = preserveNativeAsset.mediaInfo?.audioChannels;
      } else {
        const baseInfo = await new MediaProbe().probe(baseMasterPath!);
        const post = buildInsertionAudioPostArguments({
          baseMasterPath: baseMasterPath!,
          outputPath: audioPartialPath,
          durationMs: completedDurationMs,
          baseHasAudio: Boolean(baseInfo.audioCodec),
          plan: insertionAudioPlan,
          tracks: currentProject.bgmTracks,
          additionalBgmTracks: activePostBgmTracks,
          shutterPath: photoSound?.path,
          audioProcessing,
          audioProtection,
          filterScriptPath: audioFilterScriptPath,
        });
        await writeFile(audioFilterScriptPath, post.filterScript, { encoding: "utf8", flag: "wx" });
        emitProgress({
          phase: "FINALIZING",
          percent: 96,
          outTimeMs: completedDurationMs,
          expectedDurationMs: completedDurationMs,
          currentSegment: "插入 BGM/SFX＋最終 Audio Processing（影像 stream copy）",
        });
        await this.ffmpegRunner(
          this.ffmpegExecutable,
          post.args,
          completedDurationMs,
          cancelled ? undefined : signal,
          () => undefined,
          {
            outputPath,
            currentSegment: "獨立音訊混音與無損影像重新封裝",
            workingPaths: [baseMasterPath!, audioPartialPath],
            segmentIndex: checkpoint.totalSegmentCount + 2,
            segmentCount: checkpoint.totalSegmentCount + 2,
            onProcessStarted: (pid) => {
              elapsedTracker.markFfmpegStarted();
              activeFfmpegPids.add(pid);
            },
            onProcessFinished: (pid) => activeFfmpegPids.delete(pid),
            getActiveProcessIds: () => [...activeFfmpegPids],
            encoderName: `audio ${audioProcessing.codec.toLowerCase()} / video stream copy`,
            decoderName: "audio software decode / video not decoded",
            onResourceSnapshot: async (snapshot) => {
              checkpoint.latestResources = snapshot;
              const disk = await diskMonitor.snapshot("AUDIO_TEMP_RUNNING", "最終音訊混音／封裝");
              snapshot.diskUsage = disk;
              checkpoint.diskState = {
                status: "RUNNING",
                lastSnapshot: disk,
                requiredAdditionalBytes: disk.requiredAdditionalBytes,
                completedSegmentCount: checkpoint.segments.filter((item) => item.status === "COMPLETED").length,
                resumable: true,
              };
              await this.checkpoints.save(checkpoint);
              if (disk.pressureLevel === "EMERGENCY") {
                preserveAudioPartial = true;
                throw new DiskSpacePauseError(
                  "Audio TEMP 所在磁碟已低於安全需求，已停止並保留 partial。",
                  disk,
                  audioPartialPath,
                );
              }
            },
          },
        );
        expectedFinalAudioChannels = post.channels;
      }
      // Capture the version BEFORE probing; the identity handed to publication
      // must be the file whose media metadata we actually validated.
      const finishedPartial = await stat(audioPartialPath);
      if (!finishedPartial.isFile() || finishedPartial.size <= 0) throw new Error("成品暫存檔案驗證失敗。");
      const finalAudioInfo = await new MediaProbe().probe(audioPartialPath);
      if (finalAudioInfo.audioChannels !== expectedFinalAudioChannels)
        throw new Error(
          `音訊輸出驗證失敗：預期 ${expectedFinalAudioChannels} 聲道，實際 ${finalAudioInfo.audioChannels ?? "未知"} 聲道。`,
        );
      if (Math.abs((finalAudioInfo.durationMs ?? 0) - completedDurationMs) > 750)
        throw new Error("音訊後處理 A/V 時長差異超過安全範圍，已停止且不會覆蓋成品。");
      emitProgress({
        phase: "FINALIZING",
        percent: 99,
        outTimeMs: completedDurationMs,
        expectedDurationMs: basePlan.expectedDurationMs,
      });
      let outputFileVersion: ConcatRenderResult["outputFileVersion"];
      try {
        // A source replaced/written after preflight cannot be attributed to
        // the snapshot used for rendering, even if its size and mtime match.
        const stableSources = await Promise.all(
          [...assetsById.values()].map(async (asset) => {
            const observed = await stat(asset.sourcePath).catch(() => undefined);
            const expected = observedSourceVersions.get(asset.id);
            return Boolean(observed?.isFile() && expected && sameFileVersion(expected, fileVersion(observed)));
          }),
        );
        if (!stableSources.every(Boolean)) throw new Error("轉檔期間來源素材已變更，請重新整理素材後再試。");
        // Re-check file identity at commit time, after FFmpeg, so a source linked
        // or created during rendering is not replaced by a confirmed overwrite.
        // Refusing this check must preserve the validated partial as well.
        await assertOutputPathNotProtected(
          outputPath,
          [...protectedProjectPaths(project), ...protectedProjectPaths(this.store.getProject())],
          { failClosed: true },
        );
        outputFileVersion =
          (await finalizePartialOutput(audioPartialPath, outputPath, {
            allowOverwrite,
            captureVersion: fileVersion(finishedPartial),
          })) ?? null;
      } catch (error) {
        // A refused commit keeps the finished partial so the user can recover it.
        preserveAudioPartial = true;
        throw error;
      }
      // The finalizer owns removal after publication. A source path could
      // already have been repopulated by another process; never unlink it again.
      preserveAudioPartial = true;
      diskMonitor.releaseTempJob("audio-temp");
      const outputStat = await stat(outputPath);
      if (!outputStat.isFile() || outputStat.size <= 0) throw new Error("輸出檔案驗證失敗。");
      if (outputFileVersion && !sameFileVersion(outputStat, outputFileVersion)) outputFileVersion = null;
      const terminalTiming = await elapsedTracker.finish(cancelled ? "CANCELLED" : "COMPLETED");
      // Native multichannel output copies the source sound, so nothing was applied to it.
      const audioProtectionApplied = audioProtection.enabled && !preserveNativeAsset;
      const result: ConcatRenderResult = {
        jobId: randomUUID(),
        outputPath,
        // Never attribute a concurrently replaced output's bytes to this render.
        sizeBytes: finishedPartial.size,
        outputFileVersion,
        expectedDurationMs: completedDurationMs,
        transitionSeconds: request.transitionSeconds,
        resolution: request.resolution,
        videoCodec,
        purpose,
        bgmAppliedCount: activePostBgmTracks.length + insertionAudioPlan.bgmRanges.length,
        bgmScopesApplied,
        autoDubClipCount: autoDubTracks.length,
        photoShutterAppliedCount: photoSound ? photoShutterCount : 0,
        ...(!photoSound && photoShutterCount ? { photoShutterMissingCount: photoShutterCount } : {}),
        mixPolicy: audioProtectionApplied ? "VOICE_DUCK_EQ_COMPRESS_LIMIT" : "ORIGINAL_PLUS_BGM_LIMITED_0_95",
        audioProtectionApplied,
        ...(audioProtectionApplied && usesAiVoice(audioProtection) ? { aiVoiceApplied: true as const } : {}),
        audioPeakCeilingDb: audioProtectionApplied ? audioProtection.peakCeilingDb : undefined,
        audioProcessing,
        audioCodec: finalAudioInfo.audioCodec,
        audioChannels: finalAudioInfo.audioChannels,
        audioChannelLayout: finalAudioInfo.audioChannelLayout,
        audioSampleRate: finalAudioInfo.audioSampleRate,
        audioBitrate: finalAudioInfo.audioBitrate,
        audioRemuxedWithoutVideoEncode,
        cancelled,
        plannedDurationMs: cancelled ? basePlan.expectedDurationMs : undefined,
        includedIntroSegmentCount: purpose === "CONCAT" && request.prependIntro ? project.introSegments.length : 0,
        subtitleBurnedLanguages,
        subtitleTranslationProviders,
        colorPresetId: project.colorSettings.introPresetId,
        colorAppliedToMain: purpose === "CONCAT" && project.colorSettings.applyToMain,
        watermarkApplied: watermarkActive,
        mainStartCardDurationSeconds: mainStartCard?.durationSeconds,
        shortsPortrait: purpose === "SHORTS" ? true : undefined,
        aspectRatio: purpose === "SHORTS" ? "PORTRAIT_9_16" : "LANDSCAPE_16_9",
        lowMemorySegmented: lowMemoryActive,
        highSpeedMode: request.highSpeedMode === true,
        lowMemoryStageCount: lowMemoryActive ? lowMemoryStageCount : undefined,
        segmentedRender: segmentedActive,
        ...(singlePassSegmentCount ? { singlePassSegmentCount } : {}),
        segmentInputLimit: runtimePolicy.maxVisualInputsPerStage,
        resumedSegmentCount,
        attemptElapsedMs: terminalTiming?.attemptElapsedMs,
        cumulativeElapsedMs: terminalTiming?.cumulativeElapsedMs,
        insertionAudioPlan,
        videoBaseMasterReused: Boolean(persistentBase),
        pictureBaseSignature,
        finalAudioSignature,
      };
      // The final output is already committed and validated. An inaccessible
      // state/TEMP volume must not turn it into a failed render or rewrite an
      // already completed checkpoint as FAILED.
      if (checkpoint && cancelled && checkpoint.segments.some((segment) => segment.status === "COMPLETED")) {
        // The user stopped during the final join: only a playable beginning was published, so the finished
        // segments are still needed to continue.
        checkpoint.outputPath = freeResumeOutputPath(outputPath);
        checkpoint.lastError = "上次由使用者取消；已完成的片段都保留，可從這裡繼續。";
        await this.checkpoints.save(checkpoint).catch((error: unknown) => {
          console.warn("已取消輸出，但無法更新續轉資料。", error);
        });
      } else if (checkpoint)
        await this.checkpoints
          .complete(currentProject.id, checkpoint.checkpointId, cancelled ? "CANCELLED" : "COMPLETED")
          .catch((error: unknown) => {
            console.warn("影片已完成，但無法清理續轉資料。", error);
          });
      emitProgress({
        phase: "FINALIZING",
        percent: 100,
        outTimeMs: completedDurationMs,
        expectedDurationMs: basePlan.expectedDurationMs,
      });
      return result;
    } catch (error) {
      const diskPause = error instanceof DiskSpacePauseError;
      const enospc = isEnospcError(error);
      const rawError = error instanceof Error ? error.message : String(error);
      const timingStatus =
        diskPause || enospc
          ? "PAUSED_DISK_SPACE"
          : error instanceof DOMException && error.name === "AbortError"
            ? "CANCELLED"
            : "FAILED";
      const terminalTiming = await elapsedTracker.finish(timingStatus);
      if (terminalTiming) onProgress({ ...latestTimedProgress, ...terminalTiming });
      if (checkpoint) {
        // Persist the original bounded stderr/message before translating it into a
        // user-facing recovery status. v0.79 overwrote this evidence, which made
        // it impossible to distinguish a real FFmpeg ENOSPC from an app guard.
        await this.checkpoints.appendDiagnostic(checkpoint, {
          event: "RENDER_RAW_ERROR",
          error: rawError,
          diskPause,
          enospc,
          stage: existsSync(audioPartialPath) ? "FINAL_AUDIO_MUX" : existsSync(partialPath) ? "BASE_MASTER" : "UNKNOWN",
        });
        const userCancelled = error instanceof DOMException && error.name === "AbortError";
        const completedSegmentCount = checkpoint.segments.filter((segment) => segment.status === "COMPLETED").length;
        if (userCancelled && completedSegmentCount > 0) {
          // Cancelling stops the job; it must not throw away hours of finished segments.
          // 「捨棄舊進度」 is the explicit way to delete them.
          checkpoint.concatStatus = "PENDING";
          checkpoint.lastError = `上次由使用者取消；已保留 ${completedSegmentCount} 個完成片段，可從這裡繼續。`;
          await this.checkpoints.save(checkpoint);
        } else if (userCancelled) {
          await this.checkpoints.discard(currentProject.id, checkpoint.checkpointId);
        } else {
          if (diskPause || enospc) {
            const recoverablePath = existsSync(audioPartialPath)
              ? audioPartialPath
              : existsSync(partialPath)
                ? partialPath
                : undefined;
            if (recoverablePath) {
              try {
                const partialStat = await stat(recoverablePath);
                const partialInfo = await new MediaProbe().probe(recoverablePath);
                checkpoint.recoverablePartial = {
                  path: recoverablePath,
                  sizeBytes: partialStat.size,
                  durationMs: partialInfo.durationMs,
                  videoCodec: partialInfo.videoCodec,
                  audioCodec: partialInfo.audioCodec,
                  recordedAt: new Date().toISOString(),
                };
                preserveBasePartial = recoverablePath === partialPath;
                preserveAudioPartial = recoverablePath === audioPartialPath;
              } catch (partialError) {
                // Keep the file even when probe cannot validate it. Recovery is
                // a separate explicit step; the source is never deleted here.
                preserveBasePartial = recoverablePath === partialPath;
                preserveAudioPartial = recoverablePath === audioPartialPath;
                await this.checkpoints.appendDiagnostic(checkpoint, {
                  event: "RECOVERABLE_PARTIAL_PROBE_FAILED",
                  path: recoverablePath,
                  error: partialError instanceof Error ? partialError.message : String(partialError),
                });
              }
            }
            const disk = diskPause
              ? error.snapshot
              : await diskMonitor.snapshot("RENDER_ENOSPC", checkpoint.diskState?.failedPath);
            const failedPath = diskPause
              ? error.failedPath
              : (checkpoint.diskState?.failedPath ?? (existsSync(audioPartialPath) ? audioPartialPath : partialPath));
            checkpoint.concatStatus = "PAUSED_DISK_SPACE";
            const requiredAdditionalText =
              disk.requiredAdditionalBytes > 0
                ? `建議至少再釋放：${(disk.requiredAdditionalBytes / 1024 ** 3).toFixed(1)} GB`
                : "目前快照未顯示額外缺口；請重新檢查工作磁碟後再續轉。";
            checkpoint.lastError = [
              "轉檔因磁碟空間不足而中止，已完成 checkpoint 片段保留。",
              `發生磁碟：${disk.tempVolume === disk.outputVolume ? disk.tempVolume : `${disk.tempVolume} / ${disk.outputVolume}`}`,
              `失敗路徑：${failedPath ?? "未能判定"}`,
              `目前可用：${(Math.min(disk.tempFreeBytes, disk.outputFreeBytes) / 1024 ** 3).toFixed(2)} GB`,
              requiredAdditionalText,
              recoverablePath ? `已保留可檢驗的部分輸出：${recoverablePath}` : "未找到可保留的部分輸出。",
            ].join("\n");
            checkpoint.diskState = {
              status: enospc ? "FAILED_ENOSPC" : "PAUSED_DISK_SPACE",
              lastSnapshot: disk,
              failedPath,
              requiredAdditionalBytes: disk.requiredAdditionalBytes,
              completedSegmentCount: checkpoint.segments.filter((segment) => segment.status === "COMPLETED").length,
              resumable: true,
            };
          } else {
            checkpoint.concatStatus = "FAILED";
            checkpoint.lastError = error instanceof Error ? error.message : String(error);
          }
          await this.checkpoints.save(checkpoint);
          await this.checkpoints.appendDiagnostic(checkpoint, {
            event: diskPause || enospc ? "RENDER_PAUSED_DISK_SPACE" : "RENDER_FAILED",
            error: checkpoint.lastError,
            completedSegmentCount: checkpoint.segments.filter((segment) => segment.status === "COMPLETED").length,
            resources: checkpoint.latestResources,
            diskState: checkpoint.diskState,
          });
        }
      }
      if (diskPause || enospc) return Promise.reject(new Error(checkpoint?.lastError ?? String(error)));
      throw memoryFailureMessage(
        error,
        checkpoint?.segments.filter((segment) => segment.status === "COMPLETED").length ?? 0,
      );
    } finally {
      const cleanup = async (filePath: string) => {
        if (filePath)
          await rm(filePath, { force: true }).catch((error: unknown) => {
            console.warn("無法清理本次轉檔暫存檔案。", error);
          });
      };
      if (!preserveBasePartial) await cleanup(partialPath);
      await cleanup(filterScriptPath);
      await Promise.all(reducedVoiceFiles.map((file) => cleanup(file)));
      if (!preserveAudioPartial) await cleanup(audioPartialPath);
      await cleanup(audioFilterScriptPath);
      await cleanup(startCardAssPath);
      if (watermarkTextPaths)
        await Promise.all([cleanup(watermarkTextPaths.chinese), cleanup(watermarkTextPaths.english)]);
      await subtitleCleanup?.().catch((error: unknown) => console.warn("無法清理本次字幕暫存檔案。", error));
    }
  }
}
