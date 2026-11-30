import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AudioProtectionOptions,
  AudioProcessingOptions,
  BgmScopeSelection,
  ConcatRenderResult,
  IntroSuggestion,
  MainStartCardOptions,
  MainStartCueSettings,
  PostSuccessPowerPreference,
  PreviewResolution,
  PreviewRenderPurpose,
  RenderHardwareCapabilities,
  RenderVideoCodec,
  RenderClipSelection,
  ProjectManifest,
  SourceAsset,
  SubtitleBurnInOptions,
  TransitionDurationSec,
  YoutubeHandoffMode,
} from "../../shared/domain";
import {
  DEFAULT_AUDIO_PROTECTION_OPTIONS,
  DEFAULT_AUDIO_PROCESSING_OPTIONS,
  DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS,
  DEFAULT_MAIN_START_CUE_SETTINGS,
} from "../../shared/domain";
import { introSegmentsForOutput } from "../../shared/intro-duration";
import { YoutubeSettingsModal } from "./YoutubeSettingsModal";
import { YoutubeUploadModal } from "./YoutubeUploadModal";
import { MainStartCardModal } from "./MainStartCardModal";
import { OutputLibrary } from "./OutputLibrary";
import { AudioProtectionSettings } from "./AudioProtectionSettings";
import { AudioProcessingSettings } from "./AudioProcessingSettings";
import { buildInsertionAudioPlan } from "../../shared/insertion-audio-plan";

interface ConcatRenderModalProps {
  project?: ProjectManifest;
  assets: SourceAsset[];
  purpose?: PreviewRenderPurpose;
  introClips?: IntroSuggestion[];
  introSegmentMaxDurationMs?: number;
  mainClips?: RenderClipSelection[];
  confirmedSubtitleCount?: number;
  subtitlesNeedReview?: boolean;
  initialResolution?: PreviewResolution;
  projectName?: string;
  timelineRevision?: number;
  onPurposeChange?: (purpose: "CONCAT" | "INTRO") => void;
  onClose: () => void;
}

import { DEFAULT_SUBTITLE_STYLE_PROFILE } from "./concat-render/constants";
import { defaultMainStartCard, resolveRenderDefaults } from "./concat-render/render-defaults";
import {
  buildRenderItems,
  buildRenderRequest,
  estimateItemsDurationMs,
  estimateTotalDurationMs,
  resourceProfileFor,
} from "./concat-render/render-plan";
import type { RenderRequestSettings } from "./concat-render/render-plan";
import { summarizePreflightTemps } from "./concat-render/storage-derivations";
import { useBackgroundRenderAdoption } from "./concat-render/use-background-render-adoption";
import { useMountedRef } from "./concat-render/use-mounted-ref";
import { useOutputTarget } from "./concat-render/use-output-target";
import { usePlatformHandoff } from "./concat-render/use-platform-handoff";
import { useRemoteRenderPreparation } from "./concat-render/use-remote-preparation";
import { useRenderEstimate } from "./concat-render/use-render-estimate";
import { useRenderProgress } from "./concat-render/use-render-progress";
import { useRenderStart } from "./concat-render/use-render-start";
import { useResumeRecovery } from "./concat-render/use-resume-recovery";
import { useTempLocations } from "./concat-render/use-temp-locations";
import { RenderOrderAside } from "./concat-render/RenderOrderAside";
import { RenderFooterActions } from "./concat-render/RenderFooterActions";
import { RenderProgressPanel } from "./concat-render/RenderProgressPanel";
import { RenderStatusNotices } from "./concat-render/RenderStatusNotices";
import { YoutubeUploadSetting } from "./concat-render/YoutubeUploadSetting";
import { RenderPreflightSection } from "./concat-render/RenderPreflightSection";
import { OutputLocationSetting } from "./concat-render/OutputLocationSetting";
import { PostSuccessPowerSetting } from "./concat-render/PostSuccessPowerSetting";
import { SubtitleBurnSetting } from "./concat-render/SubtitleBurnSetting";
import { IntroBgmSetting } from "./concat-render/IntroBgmSetting";
import { WatermarkSetting } from "./concat-render/WatermarkSetting";
import { VideoFormatSetting } from "./concat-render/VideoFormatSetting";
import { ResolutionSetting } from "./concat-render/ResolutionSetting";
import { TransitionSetting } from "./concat-render/TransitionSetting";
import { RenderModeSetting } from "./concat-render/RenderModeSetting";
import { PrimaryOutputSetting } from "./concat-render/PrimaryOutputSetting";
import { RenderCompletePanel } from "./concat-render/RenderCompletePanel";
import { PurposeSelector } from "./concat-render/PurposeSelector";
import { ResumeOfferPanel } from "./concat-render/ResumeOfferPanel";

export function ConcatRenderModal({
  project,
  assets,
  purpose = "CONCAT",
  introClips,
  introSegmentMaxDurationMs = DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS,
  mainClips,
  confirmedSubtitleCount = 0,
  subtitlesNeedReview = false,
  initialResolution,
  projectName,
  timelineRevision,
  onPurposeChange,
  onClose,
}: ConcatRenderModalProps) {
  const [transitionSeconds, setTransitionSeconds] = useState<TransitionDurationSec>(0.3);
  const [resolution, setResolution] = useState<PreviewResolution>(initialResolution ?? "1080P");
  const [videoCodec, setVideoCodec] = useState<RenderVideoCodec>("H264_QSV");
  const [hardwareCapabilities, setHardwareCapabilities] = useState<RenderHardwareCapabilities>();
  const [lowMemorySegmented, setLowMemorySegmented] = useState(true);
  const [highSpeedMode, setHighSpeedMode] = useState(false);
  const [maximumRenderRamGiB, setMaximumRenderRamGiB] = useState(8);
  const [maximumRenderTempGiB, setMaximumRenderTempGiB] = useState<number | "AUTO">(100);
  const [includeWatermark, setIncludeWatermark] = useState(true);
  const [postSuccessPower, setPostSuccessPower] = useState<PostSuccessPowerPreference>({
    enabled: false,
    trigger: "RENDER_SUCCESS",
    action: "SHUTDOWN",
  });
  const [youtubeHandoffMode, setYoutubeHandoffMode] = useState<YoutubeHandoffMode>("CHROME_DRAG_DROP");
  const [result, setResult] = useState<ConcatRenderResult>();
  const [rendering, setRendering] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string>();
  const [backgroundNotice, setBackgroundNotice] = useState<string>();
  const mountedRef = useMountedRef();
  const [showYoutubeUpload, setShowYoutubeUpload] = useState(false);
  const [showYoutubeSettings, setShowYoutubeSettings] = useState(false);
  const [youtubeSettingsRevision, setYoutubeSettingsRevision] = useState(0);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const isIntro = purpose === "INTRO";
  const isClip = purpose === "CLIP";
  const isMain = purpose === "CONCAT";
  const isYoutubeEligible = isMain || isIntro;
  const resourceProfile = resourceProfileFor(lowMemorySegmented, highSpeedMode);
  const purposeTitle = isIntro ? "產出 Intro 預覽" : isClip ? "輸出最高 4K 時間段" : "產出串連預覽";
  const historyTitle = isIntro ? "曾經輸出的片頭預覽" : isClip ? "曾經輸出的 4K 時間段" : "曾經輸出的正片預覽";
  const [prependIntro, setPrependIntro] = useState(() => isMain && Boolean(introClips?.length));
  const [autoUploadEnabled, setAutoUploadEnabled] = useState(() => isMain);
  const [youtubeFullAutoUploadEnabled, setYoutubeFullAutoUploadEnabled] = useState(() => isMain);
  const [autoUploadStatus, setAutoUploadStatus] = useState<"DISABLED" | "ARMED" | "COUNTING" | "CANCELLED" | "OPENED">(
    () => (isMain ? "ARMED" : "DISABLED"),
  );
  const [subtitleBurnIn, setSubtitleBurnIn] = useState<SubtitleBurnInOptions>({
    enabled: false,
    tracks: [{ language: "zh-TW", position: "BOTTOM", fontSize1080p: 48 }],
    styleProfile: { ...DEFAULT_SUBTITLE_STYLE_PROFILE },
  });
  const [includeBgm, setIncludeBgm] = useState(() => isMain);
  const [bgmScopes, setBgmScopes] = useState<BgmScopeSelection>(() => ({ intro: true, main: true }));
  const [audioProtection, setAudioProtection] = useState<AudioProtectionOptions>(() => ({
    ...DEFAULT_AUDIO_PROTECTION_OPTIONS,
  }));
  const [audioProcessing, setAudioProcessing] = useState<AudioProcessingOptions>(() => ({
    ...DEFAULT_AUDIO_PROCESSING_OPTIONS,
  }));
  const [mainStartCard, setMainStartCard] = useState<MainStartCardOptions>(() => defaultMainStartCard(projectName));
  const [mainStartCardConfirmed, setMainStartCardConfirmed] = useState(false);
  const [mainStartCue, setMainStartCue] = useState<MainStartCueSettings>(
    () => project?.mainStartCue ?? { ...DEFAULT_MAIN_START_CUE_SETTINGS },
  );
  const [showMainStartCard, setShowMainStartCard] = useState(false);
  const [uploadCountdownSeconds, setUploadCountdownSeconds] = useState<number>();
  const preferencesTouchedRef = useRef(false);

  const {
    progress,
    setProgress,
    receiveProgress,
    adoptRunningJob,
    displayedAttemptElapsedMs,
    displayedCumulativeElapsedMs,
  } = useRenderProgress(rendering);
  const {
    renderTempRefreshKey,
    tempLocations,
    setTempLocations,
    tempLocationStatuses,
    setTempLocationStatuses,
    tempLocationSelection,
    setTempLocationSelection,
    saveTempLocations,
    changeTempReserve,
    addTempLocation,
    chooseTempLocation,
    moveTempLocation,
    changeTempSelection,
    setAutoFallback,
  } = useTempLocations({ setError });
  const { output, prepareAutomaticOutput, chooseOutput } = useOutputTarget({ purpose, setError });

  const effectiveIntroClips = useMemo(
    () => introSegmentsForOutput(introClips ?? [], introSegmentMaxDurationMs),
    [introClips, introSegmentMaxDurationMs],
  );
  const introDurationWarningCount = useMemo(
    () => (introClips ?? []).filter((clip) => clip.outMs - clip.inMs > introSegmentMaxDurationMs).length,
    [introClips, introSegmentMaxDurationMs],
  );
  const renderItems = useMemo(
    () => buildRenderItems({ assets, effectiveIntroClips, isIntro, isMain, mainClips, prependIntro }),
    [assets, effectiveIntroClips, isIntro, isMain, mainClips, prependIntro],
  );
  const insertionAudioPlan = useMemo(
    () =>
      project && !isClip
        ? buildInsertionAudioPlan(
            { ...project, mainStartCue },
            {
              purpose,
              transitionSeconds,
              prependIntro,
              mainStartCard: prependIntro ? mainStartCard : undefined,
              includeBgm,
            },
          )
        : undefined,
    [project, purpose, isClip, transitionSeconds, prependIntro, mainStartCard, mainStartCue, includeBgm],
  );
  const estimatedDurationMs = useMemo(
    () => estimateItemsDurationMs(renderItems, transitionSeconds),
    [renderItems, transitionSeconds],
  );
  const totalEstimatedDurationMs = useMemo(
    () =>
      estimateTotalDurationMs({
        itemsDurationMs: estimatedDurationMs,
        isMain,
        prependIntro,
        mainStartCard: {
          durationSeconds: mainStartCard.durationSeconds,
          transitionStyle: mainStartCard.transitionStyle,
        },
        transitionSeconds,
      }),
    [
      estimatedDurationMs,
      isMain,
      mainStartCard.durationSeconds,
      mainStartCard.transitionStyle,
      prependIntro,
      transitionSeconds,
    ],
  );
  const requestSettings: RenderRequestSettings = {
    outputToken: output?.token,
    renderItems,
    transitionSeconds,
    resolution,
    videoCodec,
    includeWatermark,
    audioProtection,
    audioProcessing,
    purpose,
    isMain,
    isClip,
    isYoutubeEligible,
    prependIntro,
    subtitleBurnIn,
    includeBgm,
    bgmScopes,
    totalEstimatedDurationMs,
    lowMemorySegmented,
    highSpeedMode,
    resourceProfile,
    maximumRenderRamGiB,
    maximumRenderTempGiB,
    tempLocations,
    tempLocationSelection,
    mainStartCard,
  };
  const currentRenderRequest = (resourceWarningAcknowledged = false) =>
    buildRenderRequest(requestSettings, resourceWarningAcknowledged);
  const remotePreparationFingerprint = JSON.stringify({
    outputToken: output?.token,
    transitionSeconds,
    resolution,
    videoCodec,
    includeWatermark,
    audioProtection,
    audioProcessing,
    purpose,
    prependIntro,
    subtitleBurnIn,
    includeBgm,
    bgmScopes,
    lowMemorySegmented,
    highSpeedMode,
    resourceProfile,
    maximumRenderRamGiB,
    maximumRenderTempGiB,
    tempLocations,
    tempLocationSelection,
    renderItems,
  });

  const { renderEstimate, setRenderEstimate, estimateBusy, estimateError, setEstimateError } = useRenderEstimate(
    {
      isMain,
      highSpeedMode,
      lowMemorySegmented,
      maximumRenderRamGiB,
      maximumRenderTempGiB,
      tempLocations,
      tempLocationSelection,
      output,
      prependIntro,
      renderItems,
      resolution,
      resourceProfile,
      totalEstimatedDurationMs,
      transitionSeconds,
      videoCodec,
      renderTempRefreshKey,
    },
    setHardwareCapabilities,
  );
  const { remotePreparedAt, prepareRemoteRender } = useRemoteRenderPreparation({
    remotePreparationFingerprint,
    output,
    renderEstimate,
    isMain,
    prependIntro,
    mainStartCardConfirmed,
    resourceProfile,
    currentRenderRequest,
    setShowMainStartCard,
    setError,
  });
  const {
    resumeOffer,
    setResumeOffer,
    resumeCompatibility,
    resumeStorageAnalysis,
    temporaryInventory,
    selectedArtifactIds,
    setSelectedArtifactIds,
    storageActionBusy,
    storageWizardOpen,
    setStorageWizardOpen,
    storageWizardArtifactIds,
    setStorageWizardArtifactIds,
    storageWizardAutoResume,
    setStorageWizardAutoResume,
    resumeAnalysisBusy,
    remapFromRoot,
    setRemapFromRoot,
    remapBusy,
    resumeRender,
    analyzeResume,
    executeSelectedCleanup,
    executeSuggestedStoragePlan,
    scanManualMoveAndContinue,
    submitStorageWizard,
    remapMissingResumeSegments,
    discardResume,
    discardReusableMaster,
    storageWizardTotalBytes,
    storageWizardPrimary,
    storageWizardFallback,
    clipboardWriteAvailable,
    projectedFreeAfter,
    isRegisteredTempPath,
    copyStoragePath,
    revealStoragePath,
    chooseRecoveryDestination,
    chooseMovedArtifactFolder,
  } = useResumeRecovery({
    mountedRef,
    setError,
    setBackgroundNotice,
    setHistoryRefreshKey,
    setRendering,
    setCancelling,
    setResult,
    setProgress,
    tempLocations,
    setTempLocations,
    tempLocationStatuses,
    setTempLocationStatuses,
  });
  const { startRender, cancelRender } = useRenderStart({
    mountedRef,
    output,
    settings: requestSettings,
    currentRenderRequest,
    mainStartCardConfirmed,
    autoUploadEnabled,
    setShowMainStartCard,
    setError,
    setRenderEstimate,
    setEstimateError,
    setRendering,
    setCancelling,
    setResult,
    setProgress,
    setResumeOffer,
    setHistoryRefreshKey,
    setUploadCountdownSeconds,
    setAutoUploadStatus,
    prepareAutomaticOutput,
  });
  const {
    outputOpenError,
    setOutputOpenError,
    platformHandoffBusy,
    platformHandoffNotice,
    openPlatformHandoff,
    openYoutubeChromeHandoff,
  } = usePlatformHandoff(result);

  useEffect(() => {
    const offConcatProgress = window.sourceApp.onConcatProgress(receiveProgress);
    void prepareAutomaticOutput();
    void window.sourceApp
      .getConcatRenderResumeOffer?.()
      .then((offer) => {
        if (mountedRef.current) setResumeOffer(offer);
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
    void window.sourceApp
      .getRenderHardwareCapabilities?.()
      .then((capabilities) => {
        if (mountedRef.current) setHardwareCapabilities(capabilities);
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
    void window.sourceApp
      .getUserPreferences()
      .then((preferences) => {
        if (preferencesTouchedRef.current) return;
        const defaults = resolveRenderDefaults(preferences, {
          isClip,
          isIntro,
          isMain,
          isYoutubeEligible,
          initialResolution,
          hasIntroClips: Boolean(introClips?.length),
          projectName,
          assets,
        });
        setTransitionSeconds(defaults.transitionSeconds);
        setResolution(defaults.resolution);
        setVideoCodec(defaults.videoCodec);
        setLowMemorySegmented(defaults.lowMemorySegmented);
        setHighSpeedMode(defaults.highSpeedMode);
        setMaximumRenderRamGiB(defaults.maximumRenderRamGiB);
        setMaximumRenderTempGiB(defaults.maximumRenderTempGiB);
        setTempLocations(defaults.tempLocations);
        setTempLocationSelection(defaults.tempLocationSelection);
        setIncludeWatermark(defaults.includeWatermark);
        setPostSuccessPower(defaults.postSuccessPower);
        setAudioProtection(defaults.audioProtection);
        setAudioProcessing(defaults.audioProcessing);
        setBgmScopes(defaults.bgmScopes);
        setYoutubeHandoffMode(defaults.youtubeHandoffMode);
        if (defaults.subtitleBurnIn) setSubtitleBurnIn(defaults.subtitleBurnIn);
        if (defaults.includeBgm !== undefined) setIncludeBgm(defaults.includeBgm);
        if (defaults.main) {
          setPrependIntro(defaults.main.prependIntro);
          setMainStartCard(defaults.main.mainStartCard);
          setMainStartCardConfirmed(false);
          if (defaults.main.prependIntro) setShowMainStartCard(true);
          setAutoUploadEnabled(defaults.main.autoUploadEnabled);
          setYoutubeFullAutoUploadEnabled(defaults.main.youtubeFullAutoUploadEnabled);
          setAutoUploadStatus(defaults.main.autoUploadStatus);
        }
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
    return () => offConcatProgress();
  }, [initialResolution, introClips?.length, isClip, isIntro, isMain, isYoutubeEligible, projectName]);

  const { monitoring } = useBackgroundRenderAdoption({
    mountedRef,
    setRendering,
    setError,
    setBackgroundNotice,
    setHistoryRefreshKey,
    adoptRunningJob,
  });

  const rememberRenderDefaults = (
    update: Parameters<typeof window.sourceApp.updateUserPreferences>[0]["renderDefaults"],
  ) => {
    preferencesTouchedRef.current = true;
    void window.sourceApp
      .updateUserPreferences({ renderDefaults: update })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  const updateSubtitleBurnIn = (next: SubtitleBurnInOptions) => {
    preferencesTouchedRef.current = true;
    setSubtitleBurnIn(next);
    void window.sourceApp
      .updateUserPreferences({ subtitleBurnInDefaults: next })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  // The checkbox must always remain usable for turning permanent subtitle burn-in
  // off.  Validation is only required when enabling it; this avoids a disabled
  // control trapping a previously saved "enabled" preference.
  const toggleSubtitleBurnIn = (enabled: boolean) => {
    if (enabled && (!confirmedSubtitleCount || subtitlesNeedReview)) {
      setError(
        !confirmedSubtitleCount
          ? `尚無已確認${isIntro ? "片頭" : "正片"}字幕；請先到「CC 字幕」確認並保存。`
          : `${isIntro ? "片頭" : "正片"}順序或 IN／OUT 已變更；請先重新複核並保存字幕。\n若只是不嵌入字幕，可直接取消勾選。`,
      );
      return;
    }
    setError(undefined);
    updateSubtitleBurnIn({ ...subtitleBurnIn, enabled });
  };

  const patchSubtitleTrack = (index: number, patch: Partial<SubtitleBurnInOptions["tracks"][number]>) => {
    const tracks = subtitleBurnIn.tracks.map((track, current) => (current === index ? { ...track, ...patch } : track));
    updateSubtitleBurnIn({ ...subtitleBurnIn, tracks });
  };

  const updateAudioProtection = (patch: Partial<AudioProtectionOptions>) => {
    const next = { ...audioProtection, ...patch };
    setAudioProtection(next);
    rememberRenderDefaults({ audioProtection: next });
  };
  const updateAudioProcessing = (next: AudioProcessingOptions) => {
    setAudioProcessing(next);
    rememberRenderDefaults({ audioProcessing: next });
  };

  const updatePostSuccessPower = (patch: Partial<PostSuccessPowerPreference>) => {
    const next = { ...postSuccessPower, ...patch };
    setPostSuccessPower(next);
    rememberRenderDefaults({ postSuccessPower: next });
  };

  const updateBgmScopes = (patch: Partial<BgmScopeSelection>) => {
    const next = { ...bgmScopes, ...patch };
    setBgmScopes(next);
    rememberRenderDefaults({ mainBgmScopes: next });
  };

  const subtitleFontSizeFor = (index: number) =>
    index === 0
      ? (subtitleBurnIn.styleProfile?.fontSizePx ?? DEFAULT_SUBTITLE_STYLE_PROFILE.fontSizePx)
      : (subtitleBurnIn.tracks[index]?.fontSize1080p ?? 24);

  // Called on blur/Enter only: clamp the typed draft, show the clamped value, and commit it if it changed.
  const commitSubtitleFontSize = (index: number, input: HTMLInputElement) => {
    const [min, max] = index === 0 ? [16, 72] : [24, 96];
    const clamped = Math.max(min, Math.min(max, Math.round(Number(input.value)) || min));
    input.value = String(clamped);
    if (clamped === subtitleFontSizeFor(index)) return;
    if (index === 0) updatePrimarySubtitlePreviewSize(clamped);
    else patchSubtitleTrack(index, { fontSize1080p: clamped });
  };

  const updatePrimarySubtitlePreviewSize = (fontSizePx: number) => {
    const styleProfile = {
      ...(subtitleBurnIn.styleProfile ?? DEFAULT_SUBTITLE_STYLE_PROFILE),
      fontSizePx: Math.max(16, Math.min(72, fontSizePx || 16)),
    };
    const next = { ...subtitleBurnIn, styleProfile };
    preferencesTouchedRef.current = true;
    setSubtitleBurnIn(next);
    void window.sourceApp
      .updateUserPreferences({
        subtitleBurnInDefaults: next,
        subtitlePreviewStyle: styleProfile,
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  useEffect(() => {
    if (autoUploadStatus !== "COUNTING") return;
    if ((uploadCountdownSeconds ?? 0) <= 0) {
      setAutoUploadStatus("OPENED");
      if (youtubeFullAutoUploadEnabled || youtubeHandoffMode === "OFFICIAL_API") setShowYoutubeUpload(true);
      else void openYoutubeChromeHandoff();
      return;
    }
    const timer = window.setTimeout(
      () => setUploadCountdownSeconds((current) => Math.max(0, (current ?? 0) - 1)),
      1_000,
    );
    return () => window.clearTimeout(timer);
  }, [autoUploadStatus, uploadCountdownSeconds, youtubeFullAutoUploadEnabled, youtubeHandoffMode]);

  const { preflightPrimary, preflightFallback, roughPrimaryTempBytes, roughFallbackTempBytes } =
    summarizePreflightTemps(renderEstimate, tempLocationStatuses);

  return (
    <div className="modal-backdrop" role="presentation">
      <section className="concat-modal" role="dialog" aria-modal="true" aria-label={purposeTitle}>
        <header className="modal-header">
          <div>
            <span className="eyebrow">
              {isIntro ? "INTRO PREVIEW OUTPUT" : isClip ? "SOURCE-BASED 4K CLIP" : "CONCAT PREVIEW OUTPUT"}
            </span>
            <h2>{purposeTitle}</h2>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="關閉"
            title={rendering ? "關閉視窗，轉檔繼續在背景執行" : "關閉"}
            onClick={onClose}
          >
            ×
          </button>
        </header>

        {resumeOffer && !rendering && !result && (
          <ResumeOfferPanel
            resumeOffer={resumeOffer}
            remapFromRoot={remapFromRoot}
            setRemapFromRoot={setRemapFromRoot}
            storageActionBusy={storageActionBusy}
            scanManualMoveAndContinue={scanManualMoveAndContinue}
            chooseMovedArtifactFolder={chooseMovedArtifactFolder}
            resumeCompatibility={resumeCompatibility}
            resumeStorageAnalysis={resumeStorageAnalysis}
            executeSuggestedStoragePlan={executeSuggestedStoragePlan}
            storageWizardOpen={storageWizardOpen}
            storageWizardTotalBytes={storageWizardTotalBytes}
            storageWizardPrimary={storageWizardPrimary}
            storageWizardFallback={storageWizardFallback}
            projectedFreeAfter={projectedFreeAfter}
            storageWizardArtifactIds={storageWizardArtifactIds}
            setStorageWizardArtifactIds={setStorageWizardArtifactIds}
            isRegisteredTempPath={isRegisteredTempPath}
            revealStoragePath={revealStoragePath}
            clipboardWriteAvailable={clipboardWriteAvailable}
            copyStoragePath={copyStoragePath}
            storageWizardAutoResume={storageWizardAutoResume}
            setStorageWizardAutoResume={setStorageWizardAutoResume}
            chooseRecoveryDestination={chooseRecoveryDestination}
            submitStorageWizard={submitStorageWizard}
            setStorageWizardOpen={setStorageWizardOpen}
            temporaryInventory={temporaryInventory}
            selectedArtifactIds={selectedArtifactIds}
            setSelectedArtifactIds={setSelectedArtifactIds}
            executeSelectedCleanup={executeSelectedCleanup}
            resumeAnalysisBusy={resumeAnalysisBusy}
            analyzeResume={analyzeResume}
            remapBusy={remapBusy}
            remapMissingResumeSegments={remapMissingResumeSegments}
            resumeRender={resumeRender}
            discardResume={discardResume}
          />
        )}

        {onPurposeChange && !result && (
          <PurposeSelector
            isMain={isMain}
            rendering={rendering}
            onPurposeChange={onPurposeChange}
            isIntro={isIntro}
            introClips={introClips}
          />
        )}

        {result ? (
          <RenderCompletePanel
            result={result}
            isIntro={isIntro}
            isClip={isClip}
            renderItems={renderItems}
            isYoutubeEligible={isYoutubeEligible}
            autoUploadStatus={autoUploadStatus}
            uploadCountdownSeconds={uploadCountdownSeconds}
            youtubeFullAutoUploadEnabled={youtubeFullAutoUploadEnabled}
            youtubeHandoffMode={youtubeHandoffMode}
            setAutoUploadEnabled={setAutoUploadEnabled}
            setYoutubeFullAutoUploadEnabled={setYoutubeFullAutoUploadEnabled}
            setAutoUploadStatus={setAutoUploadStatus}
            setUploadCountdownSeconds={setUploadCountdownSeconds}
            rememberRenderDefaults={rememberRenderDefaults}
            outputOpenError={outputOpenError}
            platformHandoffNotice={platformHandoffNotice}
            setOutputOpenError={setOutputOpenError}
            platformHandoffBusy={platformHandoffBusy}
            openYoutubeChromeHandoff={openYoutubeChromeHandoff}
            setShowYoutubeUpload={setShowYoutubeUpload}
            isMain={isMain}
            openPlatformHandoff={openPlatformHandoff}
            onClose={onClose}
          />
        ) : (
          <div className="concat-layout">
            <div className="concat-settings">
              {isMain && (
                <PrimaryOutputSetting
                  introClips={introClips}
                  prependIntro={prependIntro}
                  rendering={rendering}
                  setPrependIntro={setPrependIntro}
                  setMainStartCardConfirmed={setMainStartCardConfirmed}
                  setShowMainStartCard={setShowMainStartCard}
                  rememberRenderDefaults={rememberRenderDefaults}
                  mainStartCardConfirmed={mainStartCardConfirmed}
                  mainStartCard={mainStartCard}
                  mainStartCue={mainStartCue}
                />
              )}

              {!isClip && (
                <RenderModeSetting
                  isMain={isMain}
                  lowMemorySegmented={lowMemorySegmented}
                  rendering={rendering}
                  setLowMemorySegmented={setLowMemorySegmented}
                  setHighSpeedMode={setHighSpeedMode}
                  rememberRenderDefaults={rememberRenderDefaults}
                  highSpeedMode={highSpeedMode}
                  hardwareCapabilities={hardwareCapabilities}
                  setVideoCodec={setVideoCodec}
                  renderEstimate={renderEstimate}
                  maximumRenderRamGiB={maximumRenderRamGiB}
                  setMaximumRenderRamGiB={setMaximumRenderRamGiB}
                  maximumRenderTempGiB={maximumRenderTempGiB}
                  setMaximumRenderTempGiB={setMaximumRenderTempGiB}
                />
              )}

              {!isClip && (
                <TransitionSetting
                  isMain={isMain}
                  transitionSeconds={transitionSeconds}
                  rendering={rendering}
                  setTransitionSeconds={setTransitionSeconds}
                  rememberRenderDefaults={rememberRenderDefaults}
                />
              )}

              <ResolutionSetting
                isClip={isClip}
                isMain={isMain}
                resolution={resolution}
                rendering={rendering}
                setResolution={setResolution}
                rememberRenderDefaults={rememberRenderDefaults}
              />

              <VideoFormatSetting
                isClip={isClip}
                isMain={isMain}
                hardwareCapabilities={hardwareCapabilities}
                videoCodec={videoCodec}
                rendering={rendering}
                setVideoCodec={setVideoCodec}
                rememberRenderDefaults={rememberRenderDefaults}
                setHighSpeedMode={setHighSpeedMode}
              />

              {!isClip && (
                <WatermarkSetting
                  isMain={isMain}
                  includeWatermark={includeWatermark}
                  rendering={rendering}
                  setIncludeWatermark={setIncludeWatermark}
                  rememberRenderDefaults={rememberRenderDefaults}
                />
              )}

              {!isClip && (
                <IntroBgmSetting
                  isMain={isMain}
                  includeBgm={includeBgm}
                  rendering={rendering}
                  setIncludeBgm={setIncludeBgm}
                  bgmScopes={bgmScopes}
                  updateBgmScopes={updateBgmScopes}
                  rememberRenderDefaults={rememberRenderDefaults}
                  isIntro={isIntro}
                  prependIntro={prependIntro}
                />
              )}

              <AudioProtectionSettings
                value={audioProtection}
                disabled={rendering}
                stepLabel={isClip ? "04" : isMain ? "08" : "07"}
                onChange={(next) => updateAudioProtection(next)}
              />

              <AudioProcessingSettings
                value={audioProcessing}
                assets={assets}
                timelineRevision={timelineRevision}
                disabled={rendering}
                stepLabel={isClip ? "05" : isMain ? "09" : "08"}
                allowPreserveMultichannel={Boolean(
                  isClip &&
                  assets.length === 1 &&
                  (assets[0].mediaInfo?.audioChannels ?? 0) > 2 &&
                  assets[0].mediaInfo?.audioChannelLayout,
                )}
                onChange={updateAudioProcessing}
              />

              {isYoutubeEligible && (
                <SubtitleBurnSetting
                  isMain={isMain}
                  isIntro={isIntro}
                  subtitleBurnIn={subtitleBurnIn}
                  confirmedSubtitleCount={confirmedSubtitleCount}
                  subtitlesNeedReview={subtitlesNeedReview}
                  rendering={rendering}
                  toggleSubtitleBurnIn={toggleSubtitleBurnIn}
                  patchSubtitleTrack={patchSubtitleTrack}
                  subtitleFontSizeFor={subtitleFontSizeFor}
                  commitSubtitleFontSize={commitSubtitleFontSize}
                  updateSubtitleBurnIn={updateSubtitleBurnIn}
                />
              )}

              <PostSuccessPowerSetting
                isClip={isClip}
                isMain={isMain}
                postSuccessPower={postSuccessPower}
                rendering={rendering}
                updatePostSuccessPower={updatePostSuccessPower}
              />

              <OutputLocationSetting
                isClip={isClip}
                isMain={isMain}
                output={output}
                rendering={rendering}
                chooseOutput={chooseOutput}
                prepareAutomaticOutput={prepareAutomaticOutput}
              />

              <RenderPreflightSection
                renderEstimate={renderEstimate}
                estimateBusy={estimateBusy}
                rendering={rendering}
                tempLocationSelection={tempLocationSelection}
                changeTempSelection={changeTempSelection}
                tempLocations={tempLocations}
                setAutoFallback={setAutoFallback}
                addTempLocation={addTempLocation}
                tempLocationStatuses={tempLocationStatuses}
                setTempLocations={setTempLocations}
                changeTempReserve={changeTempReserve}
                saveTempLocations={saveTempLocations}
                chooseTempLocation={chooseTempLocation}
                moveTempLocation={moveTempLocation}
                preflightPrimary={preflightPrimary}
                preflightFallback={preflightFallback}
                roughPrimaryTempBytes={roughPrimaryTempBytes}
                roughFallbackTempBytes={roughFallbackTempBytes}
                resourceProfile={resourceProfile}
                discardReusableMaster={discardReusableMaster}
                estimateError={estimateError}
              />

              {isYoutubeEligible && (
                <YoutubeUploadSetting
                  isMain={isMain}
                  isIntro={isIntro}
                  youtubeHandoffMode={youtubeHandoffMode}
                  rendering={rendering}
                  youtubeFullAutoUploadEnabled={youtubeFullAutoUploadEnabled}
                  setYoutubeHandoffMode={setYoutubeHandoffMode}
                  rememberRenderDefaults={rememberRenderDefaults}
                  setYoutubeFullAutoUploadEnabled={setYoutubeFullAutoUploadEnabled}
                  setAutoUploadEnabled={setAutoUploadEnabled}
                  setAutoUploadStatus={setAutoUploadStatus}
                />
              )}

              <RenderStatusNotices
                error={error}
                progress={progress}
                displayedAttemptElapsedMs={displayedAttemptElapsedMs}
                displayedCumulativeElapsedMs={displayedCumulativeElapsedMs}
                backgroundNotice={backgroundNotice}
              />
              {rendering && (
                <RenderProgressPanel
                  progress={progress}
                  displayedAttemptElapsedMs={displayedAttemptElapsedMs}
                  displayedCumulativeElapsedMs={displayedCumulativeElapsedMs}
                  monitoring={monitoring}
                />
              )}

              <RenderFooterActions
                rendering={rendering}
                cancelling={cancelling}
                cancelRender={cancelRender}
                onClose={onClose}
                output={output}
                renderEstimate={renderEstimate}
                renderItems={renderItems}
                estimateBusy={estimateBusy}
                estimateError={estimateError}
                prepareRemoteRender={prepareRemoteRender}
                remotePreparedAt={remotePreparedAt}
                resumeOffer={resumeOffer}
                startRender={startRender}
              />
            </div>

            <RenderOrderAside
              renderItems={renderItems}
              isIntro={isIntro}
              isClip={isClip}
              introDurationWarningCount={introDurationWarningCount}
              isMain={isMain}
              prependIntro={prependIntro}
              introSegmentMaxDurationMs={introSegmentMaxDurationMs}
              insertionAudioPlan={insertionAudioPlan}
              mainStartCue={mainStartCue}
              totalEstimatedDurationMs={totalEstimatedDurationMs}
            />
          </div>
        )}
        <OutputLibrary
          purpose={isIntro ? "INTRO" : isClip ? "CLIP" : ["CONCAT", "UNKNOWN"]}
          title={historyTitle}
          refreshKey={historyRefreshKey}
          recentOnly={false}
          emptyText="目前沒有仍存在的同類型預覽檔。"
        />
      </section>
      {showYoutubeUpload && result && isYoutubeEligible && (
        <YoutubeUploadModal
          key={youtubeSettingsRevision}
          renderResult={result}
          automaticUpload={youtubeFullAutoUploadEnabled}
          onOpenSettings={() => setShowYoutubeSettings(true)}
          onClose={() => setShowYoutubeUpload(false)}
        />
      )}
      {showYoutubeSettings && (
        <YoutubeSettingsModal
          onClose={() => {
            setShowYoutubeSettings(false);
            setYoutubeSettingsRevision((current) => current + 1);
          }}
        />
      )}
      {showMainStartCard && isMain && prependIntro && (
        <MainStartCardModal
          value={mainStartCard}
          cue={mainStartCue}
          backgroundFileName={renderItems.find((item) => item.section === "MAIN")?.fileName}
          introClips={effectiveIntroClips}
          assets={assets}
          onCancel={() => {
            setShowMainStartCard(false);
            setPrependIntro(false);
            setMainStartCardConfirmed(false);
            rememberRenderDefaults({ prependIntro: false });
          }}
          onSave={(next, cue) => {
            setMainStartCard(next);
            setMainStartCue(cue);
            setMainStartCardConfirmed(true);
            setShowMainStartCard(false);
            setError(undefined);
            void window.sourceApp
              .setMainStartCue(cue)
              .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)));
            rememberRenderDefaults({ prependIntro: true, mainStartCard: next });
          }}
        />
      )}
    </div>
  );
}
