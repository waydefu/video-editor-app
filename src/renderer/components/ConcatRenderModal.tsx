import { useEffect, useMemo, useState } from "react";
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
import { Modal } from "../ui/Modal";
import { YoutubeSettingsModal } from "./YoutubeSettingsModal";
import { YoutubeUploadModal } from "./YoutubeUploadModal";
import { MainStartCardModal } from "./MainStartCardModal";
import { OutputLibrary } from "./OutputLibrary";
import { RenderDiagnosticLogPanel } from "./RenderDiagnosticLogPanel";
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
import { defaultMainStartCard, resolveRenderDefaults } from "../../shared/render-defaults";
import {
  buildRenderItems,
  buildRenderRequest,
  estimateItemsDurationMs,
  estimateTotalDurationMs,
  resourceProfileFor,
  outputBlocker,
} from "./concat-render/render-plan";
import type { RenderRequestSettings } from "./concat-render/render-plan";
import { summarizePreflightTemps } from "./concat-render/storage-derivations";
import { useBackgroundRenderAdoption } from "./concat-render/use-background-render-adoption";
import { useMountedRef } from "./concat-render/use-mounted-ref";
import { useOutputTarget } from "./concat-render/use-output-target";
import { usePlatformHandoff } from "./concat-render/use-platform-handoff";
import { useRemoteRenderPreparation } from "./concat-render/use-remote-preparation";
import { useRenderEstimate } from "./concat-render/use-render-estimate";
import { useRenderPreferenceActions } from "./concat-render/use-render-preferences";
import { useRenderProgress } from "./concat-render/use-render-progress";
import { useRenderStart } from "./concat-render/use-render-start";
import { useResumeRecovery } from "./concat-render/use-resume-recovery";
import { useTempLocations } from "./concat-render/use-temp-locations";
import { RenderOrderAside } from "./concat-render/RenderOrderAside";
import { RenderFooterActions } from "./concat-render/RenderFooterActions";
import { RenderProgressPanel } from "./concat-render/RenderProgressPanel";
import { PhotoSoundMissingNotice } from "./PhotoSoundPicker";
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
import { userErrorMessage } from "../user-error";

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
  const purposeTitle = isIntro ? "輸出片頭預覽" : isClip ? "輸出最高 4K 時間段" : "輸出串連預覽";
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

  const {
    preferencesTouchedRef,
    rememberRenderDefaults,
    toggleSubtitleBurnIn,
    patchSubtitleTrack,
    updateSubtitleBurnIn,
    updateAudioProtection,
    updateAudioProcessing,
    updatePostSuccessPower,
    updateBgmScopes,
    subtitleFontSizeFor,
    commitSubtitleFontSize,
  } = useRenderPreferenceActions({
    setError,
    isIntro,
    confirmedSubtitleCount,
    subtitlesNeedReview,
    subtitleBurnIn,
    setSubtitleBurnIn,
    audioProtection,
    setAudioProtection,
    setAudioProcessing,
    postSuccessPower,
    setPostSuccessPower,
    bgmScopes,
    setBgmScopes,
  });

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
  const blocker = outputBlocker({
    project,
    isMain,
    renderItems,
    transitionSeconds,
    generatesStartCard: isMain && prependIntro,
  });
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
    resumeOffer,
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
      .catch((reason: unknown) => setError(userErrorMessage(reason)));
    void window.sourceApp
      .getRenderHardwareCapabilities?.()
      .then((capabilities) => {
        if (mountedRef.current) setHardwareCapabilities(capabilities);
      })
      .catch((reason: unknown) => setError(userErrorMessage(reason)));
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
      .catch((reason: unknown) => setError(userErrorMessage(reason)));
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
    <>
      <Modal
        size="sheet"
        className="concat-sheet"
        bodyClassName="ui-modal__body--flush"
        title={purposeTitle}
        onClose={onClose}
        closeTitle={rendering ? "關閉視窗，轉檔繼續在背景執行" : "關閉"}
        footer={
          result ? undefined : (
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
              blocked={Boolean(blocker)}
              prepareRemoteRender={prepareRemoteRender}
              remotePreparedAt={remotePreparedAt}
              resumeOffer={resumeOffer}
              startRender={startRender}
            />
          )
        }
      >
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
              {!rendering && <PhotoSoundMissingNotice plan={() => insertionAudioPlan} />}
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
                stepLabel={isClip ? "03" : isMain ? "08" : "07"}
                onChange={(next) => updateAudioProtection(next)}
              />

              <AudioProcessingSettings
                value={audioProcessing}
                assets={assets}
                timelineRevision={timelineRevision}
                disabled={rendering}
                stepLabel={isClip ? "04" : isMain ? "09" : "08"}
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
                blocker={rendering ? undefined : blocker}
                error={error}
                progress={progress}
                displayedAttemptElapsedMs={displayedAttemptElapsedMs}
                displayedCumulativeElapsedMs={displayedCumulativeElapsedMs}
                backgroundNotice={backgroundNotice}
              />
              {error && !rendering && <RenderDiagnosticLogPanel />}
              {rendering && (
                <RenderProgressPanel
                  progress={progress}
                  displayedAttemptElapsedMs={displayedAttemptElapsedMs}
                  displayedCumulativeElapsedMs={displayedCumulativeElapsedMs}
                  monitoring={monitoring}
                />
              )}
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
      </Modal>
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
          mainBackground={renderItems.find((item) => item.section === "MAIN")}
          introClips={effectiveIntroClips}
          assets={assets}
          onDismiss={() => setShowMainStartCard(false)}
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
            void window.sourceApp.setMainStartCue(cue).catch((reason) => setError(userErrorMessage(reason)));
            rememberRenderDefaults({ prependIntro: true, mainStartCard: next });
          }}
        />
      )}
    </>
  );
}
