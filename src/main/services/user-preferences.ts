import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { isLocalAbsolutePath } from "../../shared/local-path";
import type {
  AudioProtectionOptions,
  BgmScopeSelection,
  MainStartCardOptions,
  MainStartCardTransition,
  PostSuccessPowerPreference,
  PreferenceDirectoryKey,
  PreviewResolution,
  SubtitleBurnInOptions,
  SubtitleGenerationScope,
  SubtitlePreviewStyle,
  SubtitleRenderLanguage,
  SubtitleRenderPosition,
  TransitionDurationSec,
  UserPreferences,
  UserPreferencesUpdate,
  RenderTempLocationConfig,
  ViewMode,
  VoiceInputLanguage,
  YoutubePrivacyStatus,
} from "../../shared/domain";
import {
  AUDIO_PROTECTION_RANGES,
  DEFAULT_AUDIO_PROTECTION_OPTIONS,
  DEFAULT_MAIN_START_CARD_OPTIONS,
} from "../../shared/domain";
import { sanitizeAudioProcessingOptions } from "./audio-processing";
import { cleanMainStartLineFonts, MAIN_START_EXTRA_LINE_SIZE } from "../../shared/main-start-card";
import { SUBTITLE_WRAP_MANUAL_MAX, SUBTITLE_WRAP_MANUAL_MIN } from "../../shared/subtitle-text";
import { preserveCorruptFile, writeFileAtomically } from "./atomic-output";

const DIRECTORY_KEYS = new Set<PreferenceDirectoryKey>([
  "SOURCE_MEDIA",
  "SOURCE_FOLDER",
  "INTRO_MEDIA",
  "PROJECT",
  "PREVIEW_OUTPUT",
  "OUTPUT_HISTORY",
  "SUBTITLE_OUTPUT",
  "BGM",
  "CUSTOM_PLAYER",
  "OAUTH_CLIENT",
]);
const VIEW_MODES = new Set<ViewMode>(["GRID", "LIST"]);
const TRANSITIONS = new Set<TransitionDurationSec>([0.3, 0.5, 0.7]);
const RESOLUTIONS = new Set<PreviewResolution>(["360P", "480P", "720P", "1080P", "1440P", "4K"]);
const PRIVACY = new Set<YoutubePrivacyStatus>(["unlisted", "private"]);
const VOICE_LANGUAGES = new Set<VoiceInputLanguage>(["zh-TW", "en-US"]);
const SUBTITLE_LANGUAGES = new Set<SubtitleRenderLanguage>(["zh-TW", "en", "zh-CN", "ja", "ko"]);
const SUBTITLE_POSITIONS = new Set<SubtitleRenderPosition>(["TOP", "MIDDLE", "BOTTOM"]);
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const MAIN_START_TRANSITIONS = new Set<MainStartCardTransition>(["DISSOLVE", "FADE_BLACK", "HARD_CUT"]);

const WORK_DRIVE_TEMP = "E:\\temp\\SceneryWalker";
const SYSTEM_TEMP = path.join(os.tmpdir(), "SceneryWalker");

/** A separate work drive E: is used when the computer has one; otherwise everything goes to the system TEMP. */
export function defaultRenderTempLocations(
  primaryPath: string | undefined = existsSync("E:\\") ? WORK_DRIVE_TEMP : undefined,
): RenderTempLocationConfig[] {
  if (!primaryPath)
    return [
      {
        id: "primary",
        path: SYSTEM_TEMP,
        role: "PRIMARY",
        enabled: true,
        allowFallback: true,
        reserveBytes: 2 * 1024 ** 3,
      },
    ];
  return [
    {
      id: "primary",
      path: primaryPath,
      role: "PRIMARY",
      enabled: true,
      allowFallback: true,
      reserveBytes: 1 * 1024 ** 3,
    },
    {
      id: "fallback",
      path: SYSTEM_TEMP,
      role: "FALLBACK",
      enabled: true,
      allowFallback: true,
      reserveBytes: 2 * 1024 ** 3,
    },
  ];
}

function sanitizeTempLocations(value: unknown, legacyPrimaryPath?: string): RenderTempLocationConfig[] {
  const source = Array.isArray(value) && value.length ? value : defaultRenderTempLocations();
  const locations: RenderTempLocationConfig[] = [];
  for (const entry of source) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Partial<RenderTempLocationConfig>;
    if (
      typeof item.id !== "string" ||
      !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(item.id) ||
      typeof item.path !== "string" ||
      !path.isAbsolute(item.path) ||
      !isLocalAbsolutePath(item.path) ||
      (item.role !== "PRIMARY" && item.role !== "FALLBACK")
    )
      continue;
    const resolvedPath = path.resolve(item.path);
    const volume = path.parse(resolvedPath).root.toUpperCase();
    const fallbackReserve = volume === "C:\\" ? 2 * 1024 ** 3 : 1 * 1024 ** 3;
    const storedReserve = Number.isFinite(item.reserveBytes) ? Math.max(0, Math.ceil(item.reserveBytes!)) : undefined;
    // Migrate only known v0.81/v0.82 default locations and values. The live
    // project uses E:\temp rather than the later factory subdirectory; an
    // arbitrary user-selected 20/30 GiB reserve must remain untouched.
    const normalizedPath = resolvedPath.toLowerCase();
    const legacyPrimary =
      item.role === "PRIMARY" &&
      (normalizedPath === path.resolve("E:\\temp").toLowerCase() ||
        normalizedPath === path.resolve("E:\\temp\\SceneryWalker").toLowerCase()) &&
      storedReserve === 20 * 1024 ** 3;
    const legacyFallback =
      item.role === "FALLBACK" &&
      normalizedPath === path.resolve(path.join(os.tmpdir(), "SceneryWalker")).toLowerCase() &&
      storedReserve === 30 * 1024 ** 3;
    const reserveBytes =
      storedReserve === undefined || legacyPrimary || legacyFallback ? fallbackReserve : storedReserve;
    locations.push({
      id: item.id,
      path: resolvedPath,
      role: item.role,
      enabled: item.enabled !== false,
      allowFallback: item.allowFallback !== false,
      reserveBytes,
    });
  }
  if (!locations.length) {
    return legacyPrimaryPath && path.isAbsolute(legacyPrimaryPath) && isLocalAbsolutePath(legacyPrimaryPath)
      ? defaultRenderTempLocations(path.resolve(legacyPrimaryPath))
      : defaultRenderTempLocations();
  }
  if (
    legacyPrimaryPath &&
    path.isAbsolute(legacyPrimaryPath) &&
    isLocalAbsolutePath(legacyPrimaryPath) &&
    (!Array.isArray(value) || value.length === 0)
  ) {
    const primary = locations.find((item) => item.role === "PRIMARY");
    if (primary) primary.path = path.resolve(legacyPrimaryPath);
  }
  if (!locations.some((item) => item.role === "PRIMARY")) locations[0]!.role = "PRIMARY";
  let keptPrimary = false;
  for (const location of locations) {
    if (location.role === "PRIMARY") {
      if (keptPrimary) location.role = "FALLBACK";
      keptPrimary = true;
    }
  }
  return locations;
}

function validateTempLocations(locations: unknown): RenderTempLocationConfig[] {
  if (!Array.isArray(locations) || locations.length < 1 || locations.length > 8)
    throw new Error("Render TEMP 位置數量無效。");
  const normalized = sanitizeTempLocations(locations);
  // Invalid entries are dropped, and with none left the defaults come back: compare what was asked for, not a count.
  if (
    normalized.length !== locations.length ||
    normalized.some((item, index) => item.path !== path.resolve(String(locations[index]?.path)))
  )
    throw new Error("Render TEMP 位置格式或路徑無效。");
  if (normalized.filter((item) => item.role === "PRIMARY").length !== 1)
    throw new Error("必須指定一個主要 TEMP 磁碟。");
  if (new Set(normalized.map((item) => item.id)).size !== normalized.length)
    throw new Error("Render TEMP 位置 ID 重複。");
  if (new Set(normalized.map((item) => item.path.toLocaleLowerCase())).size !== normalized.length)
    throw new Error("Render TEMP 位置不可重複。");
  return normalized;
}

export function sanitizePostSuccessPowerPreference(value: unknown): PostSuccessPowerPreference {
  const candidate = value && typeof value === "object" ? (value as Partial<PostSuccessPowerPreference>) : {};
  return {
    // Opt-in must be the literal boolean true. Old settings never gain power
    // behavior merely because a new version introduces this preference.
    enabled:
      candidate.enabled === true &&
      (candidate.trigger === "RENDER_SUCCESS" || candidate.trigger === "YOUTUBE_UPLOAD_SUCCESS") &&
      (candidate.action === "HIBERNATE" || candidate.action === "SLEEP" || candidate.action === "SHUTDOWN"),
    trigger: candidate.trigger === "YOUTUBE_UPLOAD_SUCCESS" ? "YOUTUBE_UPLOAD_SUCCESS" : "RENDER_SUCCESS",
    action: candidate.action === "HIBERNATE" || candidate.action === "SLEEP" ? candidate.action : "SHUTDOWN",
  };
}

export function sanitizeAudioProtectionOptions(value: unknown): AudioProtectionOptions {
  const fallback = DEFAULT_AUDIO_PROTECTION_OPTIONS;
  if (!value || typeof value !== "object") return { ...fallback };
  const candidate = value as Partial<AudioProtectionOptions>;
  const halfStep = (key: keyof typeof AUDIO_PROTECTION_RANGES) => {
    const parsed = Number(candidate[key]);
    const { min, max } = AUDIO_PROTECTION_RANGES[key];
    return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.round(parsed * 2) / 2)) : fallback[key];
  };
  return {
    enabled: candidate.enabled !== false,
    autoDuckVoiceAndSuddenSounds: candidate.autoDuckVoiceAndSuddenSounds !== false,
    ...(candidate.aiVoiceSeparation === true ? { aiVoiceSeparation: true as const } : {}),
    preserveDistantCrowdAmbience: candidate.preserveDistantCrowdAmbience !== false,
    preserveSceneMatchedSounds: candidate.preserveSceneMatchedSounds !== false,
    eqEnabled: candidate.eqEnabled !== false,
    maxDuckingDb: halfStep("maxDuckingDb"),
    eqReductionDb: halfStep("eqReductionDb"),
    peakCeilingDb: candidate.peakCeilingDb === -2 ? -2 : -1,
  };
}

export function sanitizeBgmScopeSelection(value: unknown): BgmScopeSelection {
  const candidate = value && typeof value === "object" ? (value as Partial<BgmScopeSelection>) : {};
  return {
    intro: typeof candidate.intro === "boolean" ? candidate.intro : true,
    main: typeof candidate.main === "boolean" ? candidate.main : true,
  };
}

export function sanitizeMainStartCardOptions(value: unknown): MainStartCardOptions {
  const fallback = DEFAULT_MAIN_START_CARD_OPTIONS;
  if (!value || typeof value !== "object") return { ...fallback };
  const candidate = value as Partial<MainStartCardOptions>;
  const number = (input: unknown, minimum: number, maximum: number, defaultValue: number) => {
    const parsed = Number(input);
    return Number.isFinite(parsed) ? Math.max(minimum, Math.min(maximum, Math.round(parsed))) : defaultValue;
  };
  const text = (input: unknown, defaultValue: string) =>
    typeof input === "string" && input.trim()
      ? input
          .replace(/[\r\n]+/g, " ")
          .trim()
          .slice(0, 80)
      : defaultValue;
  const extraSize = (input: unknown) =>
    input === undefined
      ? undefined
      : number(
          input,
          MAIN_START_EXTRA_LINE_SIZE.minimum,
          MAIN_START_EXTRA_LINE_SIZE.maximum,
          MAIN_START_EXTRA_LINE_SIZE.fallback,
        );
  // Left out when unset: a card without them must stay equal to the one an older version stored.
  const extras = {
    line3: text(candidate.line3, "") || undefined,
    line4: text(candidate.line4, "") || undefined,
    line3FontSize1080p: extraSize(candidate.line3FontSize1080p),
    line4FontSize1080p: extraSize(candidate.line4FontSize1080p),
    lineFonts: cleanMainStartLineFonts(candidate.lineFonts),
  };
  return {
    durationSeconds: number(candidate.durationSeconds, 3, 7, fallback.durationSeconds),
    line1: text(candidate.line1, fallback.line1),
    line2: text(candidate.line2, fallback.line2),
    line1FontSize1080p: number(candidate.line1FontSize1080p, 36, 180, fallback.line1FontSize1080p),
    line2FontSize1080p: number(candidate.line2FontSize1080p, 30, 160, fallback.line2FontSize1080p),
    lineGap1080p: number(candidate.lineGap1080p, 50, 240, fallback.lineGap1080p),
    overlayOpacityPercent: number(candidate.overlayOpacityPercent, 30, 85, fallback.overlayOpacityPercent),
    transitionStyle: MAIN_START_TRANSITIONS.has(candidate.transitionStyle as MainStartCardTransition)
      ? (candidate.transitionStyle as MainStartCardTransition)
      : fallback.transitionStyle,
    backgroundIntroSegmentId:
      typeof candidate.backgroundIntroSegmentId === "string" &&
      candidate.backgroundIntroSegmentId.trim() &&
      candidate.backgroundIntroSegmentId.length <= 200 &&
      !/[\r\n\0]/.test(candidate.backgroundIntroSegmentId)
        ? candidate.backgroundIntroSegmentId.trim()
        : undefined,
    ...Object.fromEntries(Object.entries(extras).filter(([, entry]) => entry !== undefined)),
  };
}

function sanitizeSubtitleGenerationScope(value: unknown): SubtitleGenerationScope {
  if (!value || typeof value !== "object") return { intro: false, main: true };
  const candidate = value as Partial<SubtitleGenerationScope>;
  const scope = { intro: candidate.intro === true, main: candidate.main !== false };
  return scope.intro || scope.main ? scope : { intro: false, main: true };
}

function sanitizeSubtitlePreviewStyle(value: unknown): SubtitlePreviewStyle {
  const fallback: SubtitlePreviewStyle = {
    verticalPositionPercent: 82,
    fontSizePx: 28,
    textColor: "#FFFFFF",
    shadowEnabled: true,
    outlineWidthPx: 2,
  };
  if (!value || typeof value !== "object") return fallback;
  const candidate = value as Partial<SubtitlePreviewStyle>;
  const number = (input: unknown, minimum: number, maximum: number, defaultValue: number) => {
    const parsed = Number(input);
    return Number.isFinite(parsed) ? Math.max(minimum, Math.min(maximum, Math.round(parsed))) : defaultValue;
  };
  const wrapLimit = (input: unknown): number | undefined => {
    const parsed = Math.floor(Number(input));
    return Number.isFinite(parsed)
      ? Math.max(SUBTITLE_WRAP_MANUAL_MIN, Math.min(SUBTITLE_WRAP_MANUAL_MAX, parsed))
      : undefined;
  };
  return {
    verticalPositionPercent: number(candidate.verticalPositionPercent, 10, 92, fallback.verticalPositionPercent),
    fontSizePx: number(candidate.fontSizePx, 16, 72, fallback.fontSizePx),
    textColor:
      typeof candidate.textColor === "string" && HEX_COLOR.test(candidate.textColor)
        ? candidate.textColor.toUpperCase()
        : fallback.textColor,
    shadowEnabled: candidate.shadowEnabled !== false,
    outlineWidthPx: number(candidate.outlineWidthPx, 0, 8, fallback.outlineWidthPx),
    maxCharactersPerLine: wrapLimit(candidate.maxCharactersPerLine),
  };
}

export function sanitizeSubtitleBurnInOptions(value: unknown): SubtitleBurnInOptions {
  const fallback: SubtitleBurnInOptions = {
    enabled: false,
    tracks: [{ language: "zh-TW", position: "BOTTOM", fontSize1080p: 48 }],
  };
  if (!value || typeof value !== "object") return fallback;
  const candidate = value as Partial<SubtitleBurnInOptions>;
  if (!Array.isArray(candidate.tracks)) return { ...fallback, enabled: Boolean(candidate.enabled) };
  const languages = new Set<SubtitleRenderLanguage>();
  const tracks = candidate.tracks.slice(0, 2).flatMap((track) => {
    if (!track || typeof track !== "object") return [];
    const language = track.language as SubtitleRenderLanguage;
    const position = track.position as SubtitleRenderPosition;
    const fontSize = Math.round(Number(track.fontSize1080p));
    if (
      !SUBTITLE_LANGUAGES.has(language) ||
      languages.has(language) ||
      !SUBTITLE_POSITIONS.has(position) ||
      !Number.isFinite(fontSize)
    )
      return [];
    languages.add(language);
    return [{ language, position, fontSize1080p: Math.max(24, Math.min(96, fontSize)) }];
  });
  const style = candidate.styleProfile;
  const styleProfile =
    style && typeof style === "object"
      ? {
          verticalPositionPercent: Math.max(
            10,
            Math.min(
              92,
              Number.isFinite(Number(style.verticalPositionPercent)) ? Number(style.verticalPositionPercent) : 82,
            ),
          ),
          fontSizePx: Math.max(
            16,
            Math.min(72, Number.isFinite(Number(style.fontSizePx)) ? Number(style.fontSizePx) : 28),
          ),
          textColor:
            typeof style.textColor === "string" && HEX_COLOR.test(style.textColor)
              ? style.textColor.toUpperCase()
              : "#FFFFFF",
          shadowEnabled: style.shadowEnabled !== false,
          outlineWidthPx: Math.max(
            0,
            Math.min(8, Number.isFinite(Number(style.outlineWidthPx)) ? Number(style.outlineWidthPx) : 2),
          ),
          maxCharactersPerLine: Number.isFinite(Math.floor(Number(style.maxCharactersPerLine)))
            ? Math.max(
                SUBTITLE_WRAP_MANUAL_MIN,
                Math.min(SUBTITLE_WRAP_MANUAL_MAX, Math.floor(Number(style.maxCharactersPerLine))),
              )
            : undefined,
        }
      : undefined;
  return {
    enabled: Boolean(candidate.enabled),
    tracks: tracks.length ? tracks : fallback.tracks,
    ...(styleProfile ? { styleProfile } : {}),
  };
}

function defaults(): UserPreferences {
  return {
    schemaVersion: 1,
    viewMode: "GRID",
    renderDefaults: {
      transitionSeconds: 0.3,
      resolution: "1080P",
      videoCodec: "H264_QSV",
      includeWatermark: true,
      audioProtection: sanitizeAudioProtectionOptions(undefined),
      audioProcessing: sanitizeAudioProcessingOptions(undefined),
      mainBgmScopes: sanitizeBgmScopeSelection(undefined),
      youtubeHandoffMode: "CHROME_DRAG_DROP",
      prependIntro: true,
      autoUpload: true,
      lowMemorySegmented: true,
      highSpeedMode: false,
      resourceProfile: "LOW_DISK",
      maximumRenderRamGiB: 8,
      maximumRenderTempGiB: 100,
      youtubeFullAutoUpload: true,
      postSuccessPower: sanitizePostSuccessPowerPreference(undefined),
      renderTemporaryFolder: undefined,
      tempLocations: defaultRenderTempLocations(),
      tempLocationSelection: "AUTO",
      introPreviewIncludeBgm: false,
      mainPreviewIncludeBgm: true,
      mainStartCard: sanitizeMainStartCardOptions(undefined),
    },
    youtubeUploadDefaults: { privacyStatus: "unlisted" },
    voiceInputLanguage: "zh-TW",
    subtitleBurnInDefaults: sanitizeSubtitleBurnInOptions(undefined),
    subtitleGenerationScope: sanitizeSubtitleGenerationScope(undefined),
    subtitlePreviewStyle: sanitizeSubtitlePreviewStyle(undefined),
    musicSuggestionDefaults: { includeTikTokTrending: false, royaltyFreeOnly: false },
    lastDirectories: {},
    updatedAt: new Date().toISOString(),
  };
}

function sanitize(value: unknown): UserPreferences {
  const fallback = defaults();
  if (!value || typeof value !== "object") return fallback;
  const candidate = value as Partial<UserPreferences>;
  const render = candidate.renderDefaults;
  const upload = candidate.youtubeUploadDefaults;
  const directories: UserPreferences["lastDirectories"] = {};
  if (candidate.lastDirectories && typeof candidate.lastDirectories === "object") {
    for (const [rawKey, rawValue] of Object.entries(candidate.lastDirectories)) {
      const key = rawKey as PreferenceDirectoryKey;
      if (DIRECTORY_KEYS.has(key) && typeof rawValue === "string" && path.isAbsolute(rawValue)) {
        directories[key] = path.resolve(rawValue);
      }
    }
  }
  return {
    schemaVersion: 1,
    viewMode: VIEW_MODES.has(candidate.viewMode as ViewMode) ? (candidate.viewMode as ViewMode) : fallback.viewMode,
    renderDefaults: {
      transitionSeconds: TRANSITIONS.has(render?.transitionSeconds as TransitionDurationSec)
        ? (render?.transitionSeconds as TransitionDurationSec)
        : fallback.renderDefaults.transitionSeconds,
      resolution: RESOLUTIONS.has(render?.resolution as PreviewResolution)
        ? (render?.resolution as PreviewResolution)
        : fallback.renderDefaults.resolution,
      videoCodec:
        render?.videoCodec === "H264" ||
        render?.videoCodec === "H265" ||
        render?.videoCodec === "H264_NVENC" ||
        render?.videoCodec === "H265_NVENC" ||
        render?.videoCodec === "H264_QSV" ||
        render?.videoCodec === "H265_QSV"
          ? render.videoCodec
          : fallback.renderDefaults.videoCodec,
      includeWatermark:
        typeof render?.includeWatermark === "boolean"
          ? render.includeWatermark
          : fallback.renderDefaults.includeWatermark,
      audioProtection: sanitizeAudioProtectionOptions(render?.audioProtection),
      audioProcessing: sanitizeAudioProcessingOptions(render?.audioProcessing),
      mainBgmScopes: sanitizeBgmScopeSelection(render?.mainBgmScopes),
      youtubeHandoffMode:
        render?.youtubeHandoffMode === "OFFICIAL_API" || render?.youtubeHandoffMode === "CHROME_DRAG_DROP"
          ? render.youtubeHandoffMode
          : fallback.renderDefaults.youtubeHandoffMode,
      prependIntro:
        typeof render?.prependIntro === "boolean" ? render.prependIntro : fallback.renderDefaults.prependIntro,
      autoUpload: typeof render?.autoUpload === "boolean" ? render.autoUpload : fallback.renderDefaults.autoUpload,
      lowMemorySegmented:
        typeof render?.lowMemorySegmented === "boolean"
          ? render.lowMemorySegmented
          : fallback.renderDefaults.lowMemorySegmented,
      highSpeedMode:
        typeof render?.highSpeedMode === "boolean" ? render.highSpeedMode : fallback.renderDefaults.highSpeedMode,
      resourceProfile:
        render?.resourceProfile === "LOW_DISK" ||
        render?.resourceProfile === "BALANCED" ||
        render?.resourceProfile === "HIGH_SPEED"
          ? render.resourceProfile
          : render?.highSpeedMode === true
            ? "HIGH_SPEED"
            : render?.lowMemorySegmented === false
              ? "BALANCED"
              : fallback.renderDefaults.resourceProfile,
      maximumRenderRamGiB:
        Number.isFinite(render?.maximumRenderRamGiB) &&
        Number(render?.maximumRenderRamGiB) >= 4 &&
        Number(render?.maximumRenderRamGiB) <= 64
          ? Number(render?.maximumRenderRamGiB)
          : fallback.renderDefaults.maximumRenderRamGiB,
      maximumRenderTempGiB:
        render?.maximumRenderTempGiB === "AUTO"
          ? "AUTO"
          : Number.isFinite(render?.maximumRenderTempGiB) &&
              Number(render?.maximumRenderTempGiB) >= 20 &&
              Number(render?.maximumRenderTempGiB) <= 4096
            ? Number(render?.maximumRenderTempGiB)
            : fallback.renderDefaults.maximumRenderTempGiB,
      youtubeFullAutoUpload:
        typeof render?.youtubeFullAutoUpload === "boolean"
          ? render.youtubeFullAutoUpload
          : fallback.renderDefaults.youtubeFullAutoUpload,
      postSuccessPower: sanitizePostSuccessPowerPreference(render?.postSuccessPower),
      renderTemporaryFolder:
        typeof render?.renderTemporaryFolder === "string" &&
        path.isAbsolute(render.renderTemporaryFolder) &&
        isLocalAbsolutePath(render.renderTemporaryFolder)
          ? path.resolve(render.renderTemporaryFolder)
          : undefined,
      tempLocations: sanitizeTempLocations(render?.tempLocations, render?.renderTemporaryFolder),
      tempLocationSelection:
        render?.tempLocationSelection === "PRIMARY" || render?.tempLocationSelection === "FALLBACK"
          ? render.tempLocationSelection
          : "AUTO",
      introPreviewIncludeBgm:
        typeof render?.introPreviewIncludeBgm === "boolean"
          ? render.introPreviewIncludeBgm
          : fallback.renderDefaults.introPreviewIncludeBgm,
      mainPreviewIncludeBgm:
        typeof render?.mainPreviewIncludeBgm === "boolean"
          ? render.mainPreviewIncludeBgm
          : fallback.renderDefaults.mainPreviewIncludeBgm,
      mainStartCard: sanitizeMainStartCardOptions(render?.mainStartCard),
    },
    youtubeUploadDefaults: {
      privacyStatus: PRIVACY.has(upload?.privacyStatus as YoutubePrivacyStatus)
        ? (upload?.privacyStatus as YoutubePrivacyStatus)
        : fallback.youtubeUploadDefaults.privacyStatus,
    },
    voiceInputLanguage: VOICE_LANGUAGES.has(candidate.voiceInputLanguage as VoiceInputLanguage)
      ? (candidate.voiceInputLanguage as VoiceInputLanguage)
      : fallback.voiceInputLanguage,
    subtitleBurnInDefaults: sanitizeSubtitleBurnInOptions(candidate.subtitleBurnInDefaults),
    subtitleGenerationScope: sanitizeSubtitleGenerationScope(candidate.subtitleGenerationScope),
    subtitlePreviewStyle: sanitizeSubtitlePreviewStyle(candidate.subtitlePreviewStyle),
    musicSuggestionDefaults: {
      includeTikTokTrending: candidate.musicSuggestionDefaults?.includeTikTokTrending === true,
      royaltyFreeOnly: candidate.musicSuggestionDefaults?.royaltyFreeOnly === true,
    },
    agentControlEnabled: candidate.agentControlEnabled === true,
    remoteControlRemember: candidate.remoteControlRemember === true,
    lastDirectories: directories,
    updatedAt: typeof candidate.updatedAt === "string" ? candidate.updatedAt : fallback.updatedAt,
  };
}

export class UserPreferencesStore {
  readonly settingsPath: string;
  private current = defaults();
  private writeChain: Promise<void> = Promise.resolve();

  constructor(dataRoot: string) {
    this.settingsPath = path.join(dataRoot, "settings", "user-preferences.json");
  }

  async initialize(): Promise<void> {
    await mkdir(path.dirname(this.settingsPath), { recursive: true });
    try {
      this.current = sanitize(JSON.parse(await readFile(this.settingsPath, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
      if (error instanceof SyntaxError) {
        // Preserve the only copy of invalid settings bytes before recovering safely.
        await preserveCorruptFile(this.settingsPath);
      }
      const next = defaults();
      await this.writeNow(next);
      this.current = next;
    }
  }

  snapshot(): UserPreferences {
    return structuredClone(this.current);
  }

  async setRenderTempLocations(locations: RenderTempLocationConfig[]): Promise<UserPreferences> {
    const sanitized = validateTempLocations(locations);
    await this.mutate((next) => {
      next.renderDefaults.tempLocations = sanitized;
    });
    return this.snapshot();
  }

  getLastDirectory(key: PreferenceDirectoryKey, fallback: string): string {
    if (!DIRECTORY_KEYS.has(key)) throw new Error("偏好路徑類型無效。");
    return this.current.lastDirectories[key] ?? fallback;
  }

  async rememberDirectory(
    key: PreferenceDirectoryKey,
    selectedPath: string,
    selectedIsDirectory = false,
  ): Promise<void> {
    if (!DIRECTORY_KEYS.has(key)) throw new Error("偏好路徑類型無效。");
    if (typeof selectedPath !== "string" || !path.isAbsolute(selectedPath)) throw new Error("只能記住絕對路徑。");
    const directory = path.resolve(selectedIsDirectory ? selectedPath : path.dirname(selectedPath));
    await this.mutate((next) => {
      next.lastDirectories[key] = directory;
    });
  }

  async update(update: UserPreferencesUpdate): Promise<UserPreferences> {
    if (!update || typeof update !== "object") throw new Error("使用偏好設定格式無效。");
    await this.mutate((next) => {
      if (update.viewMode !== undefined) {
        if (!VIEW_MODES.has(update.viewMode)) throw new Error("檢視方式無效。");
        next.viewMode = update.viewMode;
      }
      if (update.renderDefaults) {
        const render = update.renderDefaults;
        if (render.transitionSeconds !== undefined) {
          if (!TRANSITIONS.has(render.transitionSeconds)) throw new Error("疊化秒數無效。");
          next.renderDefaults.transitionSeconds = render.transitionSeconds;
        }
        if (render.resolution !== undefined) {
          if (!RESOLUTIONS.has(render.resolution)) throw new Error("預覽解析度無效。");
          next.renderDefaults.resolution = render.resolution;
        }
        if (render.videoCodec !== undefined) {
          if (
            render.videoCodec !== "H265" &&
            render.videoCodec !== "H264" &&
            render.videoCodec !== "H264_NVENC" &&
            render.videoCodec !== "H265_NVENC" &&
            render.videoCodec !== "H265_QSV" &&
            render.videoCodec !== "H264_QSV"
          )
            throw new Error("影片格式無效。");
          next.renderDefaults.videoCodec = render.videoCodec;
        }
        if (render.includeWatermark !== undefined)
          next.renderDefaults.includeWatermark = Boolean(render.includeWatermark);
        if (render.audioProtection !== undefined)
          next.renderDefaults.audioProtection = sanitizeAudioProtectionOptions(render.audioProtection);
        if (render.audioProcessing !== undefined)
          next.renderDefaults.audioProcessing = sanitizeAudioProcessingOptions(render.audioProcessing);
        if (render.mainBgmScopes !== undefined)
          next.renderDefaults.mainBgmScopes = sanitizeBgmScopeSelection(render.mainBgmScopes);
        if (render.youtubeHandoffMode !== undefined) {
          if (render.youtubeHandoffMode !== "CHROME_DRAG_DROP" && render.youtubeHandoffMode !== "OFFICIAL_API")
            throw new Error("YouTube 上傳交接方式無效。");
          next.renderDefaults.youtubeHandoffMode = render.youtubeHandoffMode;
        }
        if (render.prependIntro !== undefined) next.renderDefaults.prependIntro = Boolean(render.prependIntro);
        if (render.autoUpload !== undefined) next.renderDefaults.autoUpload = Boolean(render.autoUpload);
        if (render.lowMemorySegmented !== undefined)
          next.renderDefaults.lowMemorySegmented = Boolean(render.lowMemorySegmented);
        if (render.highSpeedMode !== undefined) next.renderDefaults.highSpeedMode = Boolean(render.highSpeedMode);
        if (render.resourceProfile !== undefined) {
          if (
            render.resourceProfile !== "LOW_DISK" &&
            render.resourceProfile !== "BALANCED" &&
            render.resourceProfile !== "HIGH_SPEED"
          )
            throw new Error("轉檔資源模式無效。");
          next.renderDefaults.resourceProfile = render.resourceProfile;
        }
        if (render.maximumRenderRamGiB !== undefined) {
          const value = Number(render.maximumRenderRamGiB);
          if (!Number.isFinite(value) || value < 4 || value > 64) throw new Error("最大轉檔 RAM 必須介於 4–64 GB。");
          next.renderDefaults.maximumRenderRamGiB = value;
        }
        if (render.maximumRenderTempGiB !== undefined) {
          const value = render.maximumRenderTempGiB;
          if (value !== "AUTO" && (!Number.isFinite(Number(value)) || Number(value) < 20 || Number(value) > 4096))
            throw new Error("最大 Render TEMP 必須為 Auto 或 20–4096 GB。");
          next.renderDefaults.maximumRenderTempGiB = value === "AUTO" ? "AUTO" : Number(value);
        }
        if (render.youtubeFullAutoUpload !== undefined)
          next.renderDefaults.youtubeFullAutoUpload = Boolean(render.youtubeFullAutoUpload);
        if (render.postSuccessPower !== undefined)
          next.renderDefaults.postSuccessPower = sanitizePostSuccessPowerPreference(render.postSuccessPower);
        if (render.renderTemporaryFolder !== undefined) {
          if (
            typeof render.renderTemporaryFolder !== "string" ||
            !path.isAbsolute(render.renderTemporaryFolder) ||
            !isLocalAbsolutePath(render.renderTemporaryFolder)
          )
            throw new Error("Render Temporary Folder 必須是絕對路徑。");
          next.renderDefaults.renderTemporaryFolder = path.resolve(render.renderTemporaryFolder);
          const chosen = path.resolve(render.renderTemporaryFolder);
          const locations = sanitizeTempLocations(next.renderDefaults.tempLocations);
          // Choosing another folder on a computer that only used the system TEMP keeps the system TEMP as fallback.
          const onlySystemTemp = locations.length === 1 && locations[0].path === SYSTEM_TEMP && chosen !== SYSTEM_TEMP;
          next.renderDefaults.tempLocations = onlySystemTemp
            ? defaultRenderTempLocations(chosen)
            : locations.map((item) => (item.role === "PRIMARY" ? { ...item, path: chosen } : item));
        }
        if (render.tempLocations !== undefined) {
          const locations = validateTempLocations(render.tempLocations);
          next.renderDefaults.tempLocations = locations;
        }
        if (render.tempLocationSelection !== undefined) {
          if (
            render.tempLocationSelection !== "AUTO" &&
            render.tempLocationSelection !== "PRIMARY" &&
            render.tempLocationSelection !== "FALLBACK"
          )
            throw new Error("Render TEMP 選址模式無效。");
          next.renderDefaults.tempLocationSelection = render.tempLocationSelection;
        }
        if (render.introPreviewIncludeBgm !== undefined)
          next.renderDefaults.introPreviewIncludeBgm = Boolean(render.introPreviewIncludeBgm);
        if (render.mainPreviewIncludeBgm !== undefined)
          next.renderDefaults.mainPreviewIncludeBgm = Boolean(render.mainPreviewIncludeBgm);
        if (render.mainStartCard !== undefined)
          next.renderDefaults.mainStartCard = sanitizeMainStartCardOptions(render.mainStartCard);
      }
      if (update.youtubeUploadDefaults?.privacyStatus !== undefined) {
        if (!PRIVACY.has(update.youtubeUploadDefaults.privacyStatus)) throw new Error("YouTube 可見度設定無效。");
        next.youtubeUploadDefaults.privacyStatus = update.youtubeUploadDefaults.privacyStatus;
      }
      if (update.agentControlEnabled !== undefined) next.agentControlEnabled = update.agentControlEnabled === true;
      if (update.remoteControlRemember !== undefined)
        next.remoteControlRemember = update.remoteControlRemember === true;
      if (update.voiceInputLanguage !== undefined) {
        if (!VOICE_LANGUAGES.has(update.voiceInputLanguage)) throw new Error("語音輸入語言無效。");
        next.voiceInputLanguage = update.voiceInputLanguage;
      }
      if (update.subtitleBurnInDefaults !== undefined) {
        const sanitized = sanitizeSubtitleBurnInOptions(update.subtitleBurnInDefaults);
        if (sanitized.enabled && sanitized.tracks.length < 1) throw new Error("啟用字幕嵌入時至少需要選擇一種語言。");
        next.subtitleBurnInDefaults = sanitized;
      }
      if (update.subtitleGenerationScope !== undefined) {
        const sanitized = sanitizeSubtitleGenerationScope(update.subtitleGenerationScope);
        if (!update.subtitleGenerationScope.intro && !update.subtitleGenerationScope.main)
          throw new Error("片頭與正片至少需要選擇一項字幕範圍。");
        next.subtitleGenerationScope = sanitized;
      }
      if (update.subtitlePreviewStyle !== undefined) {
        next.subtitlePreviewStyle = sanitizeSubtitlePreviewStyle(update.subtitlePreviewStyle);
      }
      if (update.musicSuggestionDefaults?.includeTikTokTrending !== undefined) {
        next.musicSuggestionDefaults.includeTikTokTrending = Boolean(
          update.musicSuggestionDefaults.includeTikTokTrending,
        );
      }
      if (update.musicSuggestionDefaults?.royaltyFreeOnly !== undefined) {
        next.musicSuggestionDefaults.royaltyFreeOnly = Boolean(update.musicSuggestionDefaults.royaltyFreeOnly);
      }
    });
    return this.snapshot();
  }

  private async mutate(mutator: (next: UserPreferences) => void): Promise<void> {
    const operation = this.writeChain.then(async () => {
      const next = structuredClone(this.current);
      mutator(next);
      next.updatedAt = new Date().toISOString();
      await this.writeNow(next);
      this.current = next;
    });
    this.writeChain = operation.catch(() => undefined);
    await operation;
  }

  private async writeNow(value: UserPreferences): Promise<void> {
    await writeFileAtomically(this.settingsPath, `${JSON.stringify(value, null, 2)}\n`);
  }
}
