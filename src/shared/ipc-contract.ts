/**
 * Single source of truth for the Electron IPC surface between the renderer (via preload) and the main process.
 *
 * - `IpcInvokeContract` maps every `ipcRenderer.invoke` / `ipcMain.handle` channel to its argument tuple and result.
 * - `IPC_CHANNELS` is the runtime list of those channels; it must stay exhaustive and free of extras (checked by
 *   `satisfies`). `"project"` channels are registered with `handleProject` (project-scoped admission), the rest
 *   with `handle`.
 * - `IpcEventContract` lists main -> renderer events (`webContents.send` / `ipcRenderer.on`).
 * - `IpcSendContract` lists renderer -> main fire-and-forget messages (`ipcRenderer.send` / `ipcMain.on`).
 *
 * Types only describe the shapes; argument shapes are checked at runtime in `src/main/ipc/arg-guards.ts`.
 */
import type {
  AgentControlStatus,
  AiAccountSaveInput,
  AiAnalysisProgress,
  AiPublishAssets,
  AiPublishGenerationOptions,
  AiStoryContext,
  AiSubtitleGenerationOptions,
  AppApi,
  AudioPreviewRequest,
  AudioTrackGates,
  BackgroundJobSnapshot,
  BgmTrack,
  BrowserUploadPlatform,
  ConcatRenderEstimateRequest,
  ConcatRenderProgress,
  ConcatRenderRequest,
  ExecuteResumeStoragePlanRequest,
  ExecuteTemporaryArtifactActionsRequest,
  ExternalMediaTarget,
  ExternalPlayerId,
  ExternalPlayerSettingsUpdate,
  GeminiReviewSettingsUpdate,
  ImportProgress,
  InsertionAudioScope,
  InsertionAudioSettings,
  IntroAnalysisProgress,
  IntroSuggestion,
  MainExclusionRange,
  MainStartCardOptions,
  MainStartCueSettings,
  MaterialSubtitleAnalysisRequest,
  MusicSuggestionRequest,
  PlacementRequest,
  PostSuccessPowerStatus,
  PreviewVariant,
  ProjectChangedEvent,
  ProjectColorSettings,
  PublishProgress,
  RemoteControlStatus,
  RenderCheckpointRemapRequest,
  RenderTempLocationConfig,
  RenderTempLocationStatus,
  ShortsFraming,
  SortMode,
  SubtitleAiCheckAction,
  SubtitleAiCheckProgress,
  SubtitleAiCheckRequest,
  SubtitleCue,
  SubtitleTimelineScope,
  SubtitleVisualAnalysisOptions,
  SubtitleVisualAnalysisProgress,
  SubtitleVisualCueRegenerateRequest,
  ThumbnailRenderRequest,
  TransitionDurationSec,
  TranslationSettingsUpdate,
  UserPreferencesUpdate,
  VoiceInputRequest,
  VolumeSegment,
  WatermarkSettings,
  YoutubeSettingsUpdate,
  YoutubeUploadProgress,
  YoutubeUploadRequest,
  ZoomSegment,
} from "./domain";

type Api<K extends keyof AppApi> = Awaited<ReturnType<Required<AppApi>[K]>>;

interface IpcInvokeContract {
  "ai:models:refresh": { args: [provider: "OPENAI" | "GEMINI", accountId?: string]; result: Api<"refreshAiModels"> };
  "ai:vision:test": {
    args: [provider: "OPENAI" | "GEMINI", accountId?: string, modelId?: string];
    result: Api<"testAiVision">;
  };
  "app:get-info": { args: []; result: Api<"getAppInfo"> };
  "power-action:get-status": { args: []; result: Api<"getPostSuccessPowerStatus"> };
  "power-action:cancel": { args: []; result: Api<"cancelPostSuccessPower"> };
  "power-action:dismiss": { args: []; result: Api<"dismissPostSuccessPower"> };
  "voice-model:get-status": { args: []; result: Api<"getVoiceModelStatus"> };
  "voice-model:install": { args: []; result: Api<"installVoiceModel"> };
  "agent-control:get-status": { args: []; result: Api<"getAgentControlStatus"> };
  "agent-control:set-enabled": { args: [enabled: boolean]; result: Api<"setAgentControlEnabled"> };
  "remote-control:get-status": { args: []; result: Api<"getRemoteControlStatus"> };
  "remote-control:enable": { args: []; result: Api<"enableRemoteControl"> };
  "remote-control:disable": { args: []; result: Api<"disableRemoteControl"> };
  "remote-control:rotate-pairing": { args: []; result: Api<"rotateRemotePairing"> };
  "remote-control:set-remember": { args: [remember: boolean]; result: Api<"setRemoteControlRemember"> };
  "preferences:get": { args: []; result: Api<"getUserPreferences"> };
  "background:get-jobs": { args: []; result: Api<"getBackgroundJobs"> };
  "preferences:update": { args: [update: UserPreferencesUpdate]; result: Api<"updateUserPreferences"> };
  "render-temp:choose": { args: []; result: Api<"chooseRenderTemporaryFolder"> };
  "render-temp:validate": { args: [targetPath: string]; result: Api<"validateRenderTemporaryFolder"> };
  "render-temp:list": { args: []; result: RenderTempLocationStatus[] };
  "render-temp:choose-location": {
    args: [];
    result: { path: string; volume: string; freeBytes: number; capacityBytes: number } | null;
  };
  "render-temp:set-locations": { args: [locations: RenderTempLocationConfig[]]; result: RenderTempLocationConfig[] };
  "render-temp:reveal": { args: []; result: Api<"revealRenderTemporaryFolder"> };
  "render-temp:reveal-registered": { args: [requestedPath: string]; result: Api<"revealRegisteredRenderTempPath"> };
  "project:get": { args: []; result: Api<"getProject"> };
  "project:history-state": { args: []; result: Api<"getProjectHistoryState"> };
  "project:undo": { args: []; result: Api<"undoProject"> };
  "project:redo": { args: []; result: Api<"redoProject"> };
  "project:get-file-state": { args: []; result: Api<"getProjectFileState"> };
  "project:save": { args: []; result: Api<"saveProject"> };
  "project:save-as": { args: []; result: Api<"saveProjectAs"> };
  "project:new": { args: []; result: Api<"newProject"> };
  "project:open": { args: []; result: Api<"openProject"> };
  "project:open-backup": { args: []; result: Api<"openProjectBackup"> };
  "source:choose-files": { args: []; result: Api<"chooseFiles"> };
  "source:import-dropped": { args: [paths: string[]]; result: Api<"importDropped"> };
  "source:list-missing": { args: []; result: Api<"listMissingMedia"> };
  "source:relink": { args: [mediaId?: string]; result: Api<"relinkMedia"> };
  "source:choose-folder": { args: []; result: Api<"chooseFolder"> };
  "intro:choose-files": { args: []; result: Api<"chooseIntroFiles"> };
  "source:cancel-import": { args: []; result: Api<"cancelImport"> };
  "main:remove-asset": { args: [assetId: string]; result: Api<"removeMainAsset"> };
  "main:restore-asset": { args: [assetId: string]; result: Api<"restoreMainAsset"> };
  "intro:set-segments": { args: [segments: IntroSuggestion[]]; result: Api<"setIntroSegments"> };
  "intro:set-target-duration": { args: [durationMs: number]; result: Api<"setIntroTargetDuration"> };
  "intro:set-segment-max-duration": { args: [durationMs: number]; result: Api<"setIntroSegmentMaxDuration"> };
  "project:set-color-settings": { args: [settings: ProjectColorSettings]; result: Api<"setProjectColorSettings"> };
  "project:set-watermark-settings": { args: [settings: WatermarkSettings]; result: Api<"setWatermarkSettings"> };
  "project:set-shorts-framing": { args: [framing: ShortsFraming]; result: Api<"setShortsFraming"> };
  "intro:remove-segment": { args: [segmentId: string]; result: Api<"removeIntroSegment"> };
  "intro:restore-segment": { args: [segmentId: string]; result: Api<"restoreIntroSegment"> };
  "source:set-preview-range": { args: [assetId: string, inMs: number, outMs: number]; result: Api<"setPreviewRange"> };
  "source:set-image-duration": { args: [assetId: string, durationMs: number]; result: Api<"setImageDuration"> };
  "source:set-photo-sound": { args: [assetId: string, enabled: boolean]; result: Api<"setPhotoSoundEnabled"> };
  "project:set-photo-sound-delay": { args: [delayMs: number]; result: Api<"setPhotoSoundDelay"> };
  "photo-sound:get-state": { args: []; result: Api<"getPhotoSoundState"> };
  "photo-sound:choose": { args: []; result: Api<"choosePhotoSound"> };
  "photo-sound:use-default": { args: []; result: Api<"useDefaultPhotoSound"> };
  "source:set-dub-with-bgm": { args: [assetId: string, enabled: boolean]; result: Api<"setDubWithBgm"> };
  "main:set-audio-gates": { args: [assetId: string, gates: AudioTrackGates]; result: Api<"setMainAudioGates"> };
  "main:set-start-cue": { args: [settings: MainStartCueSettings]; result: Api<"setMainStartCue"> };
  "main:preview-start-card": { args: [card: MainStartCardOptions]; result: Api<"previewMainStartCard"> };
  "main:add-media-insertion": {
    args: [
      anchorVideoAssetId: string,
      insertedAssetId: string,
      atMs: number,
      sourceRange?: { inMs: number; outMs: number },
    ];
    result: Api<"addMediaInsertion">;
  };
  "main:update-media-insertion": {
    args: [insertionId: string, atMs: number, sourceRange: { inMs: number; outMs: number }];
    result: Api<"updateMediaInsertion">;
  };
  "insertion-audio:set": {
    args: [scope: InsertionAudioScope, instanceId: string, settings: InsertionAudioSettings];
    result: Api<"setInsertionAudio">;
  };
  "main:remove-media-insertion": { args: [insertionId: string]; result: Api<"removeMediaInsertion"> };
  "main:move-media-insertion": { args: [insertionId: string, toIndex: number]; result: Api<"moveMediaInsertion"> };
  "source:set-volume-segments": {
    args: [assetId: string, segments: VolumeSegment[]];
    result: Api<"setVolumeSegments">;
  };
  "main:set-exclusion-ranges": {
    args: [assetId: string, ranges: MainExclusionRange[]];
    result: Api<"setMainExclusionRanges">;
  };
  "main:set-zoom-segments": { args: [assetId: string, segments: ZoomSegment[]]; result: Api<"setZoomSegments"> };
  "project:place-asset": { args: [assetId: string, placement: PlacementRequest]; result: Api<"placeAsset"> };
  "project:move-asset": { args: [assetId: string, toIndex: number]; result: Api<"moveTimelineAsset"> };
  "project:copy-asset": { args: [assetId: string, splitAtMs?: number]; result: Api<"copyTimelineAsset"> };
  "project:set-timeline-transition": {
    args: [seconds: TransitionDurationSec];
    result: Api<"setTimelineTransitionSeconds">;
  };
  "subtitle:force-re-review": { args: [scopes: SubtitleTimelineScope[]]; result: Api<"forceSubtitleReReview"> };
  "source:metadata": { args: [assetId: string]; result: Api<"ensureMetadata"> };
  "project:set-sort": { args: [sortMode: SortMode]; result: Api<"setSortMode"> };
  "preview:ensure": { args: [assetId: string, variant: PreviewVariant]; result: Api<"ensurePreview"> };
  "preview:cancel": { args: [assetId: string, variant: PreviewVariant]; result: Api<"cancelPreview"> };
  "preview:ensure-clip": { args: [assetId: string, inMs: number, outMs: number]; result: Api<"ensureClipPreview"> };
  "preview:cancel-clip": { args: [assetId: string, inMs: number, outMs: number]; result: Api<"cancelClipPreview"> };
  "preview:ensure-intro-thumbnail": {
    args: [assetId: string, inMs: number, outMs: number];
    result: Api<"ensureIntroThumbnail">;
  };
  "audio-preview:create": { args: [request: AudioPreviewRequest]; result: Api<"createAudioPreview"> };
  "audio-preview:cancel": { args: []; result: Api<"cancelAudioPreview"> };
  "concat:choose-output": { args: [suggestedName: string]; result: Api<"chooseConcatOutput"> };
  "concat:prepare-output": { args: [suggestedName: string]; result: Api<"prepareConcatOutput"> };
  "concat:estimate": { args: [request: ConcatRenderEstimateRequest]; result: Api<"estimateConcatRender"> };
  "render-hardware:get": { args: [force?: boolean]; result: Api<"getRenderHardwareCapabilities"> };
  "render-benchmark:run": { args: []; result: Api<"runRenderPerformanceBenchmark"> };
  "concat:start": { args: [request: ConcatRenderRequest]; result: Api<"startConcatRender"> };
  "remote-control:prepare-render": { args: [request: ConcatRenderRequest]; result: Api<"prepareRemoteRender"> };
  "remote-control:clear-prepared-render": { args: []; result: Api<"clearRemotePreparedRender"> };
  "concat:resume-offer": { args: []; result: Api<"getConcatRenderResumeOffer"> };
  "concat:latest-diagnostic-log": { args: []; result: Api<"getLatestConcatDiagnosticLog"> };
  "concat:analyze-resume": { args: [checkpointId: string]; result: Api<"analyzeConcatRenderResume"> };
  "concat:analyze-resume-storage": { args: [checkpointId: string]; result: Api<"analyzeConcatRenderStorage"> };
  "concat:execute-resume-storage-plan": {
    args: [request: ExecuteResumeStoragePlanRequest];
    result: Api<"executeConcatRenderStoragePlan">;
  };
  "concat:scan-remap-artifacts": { args: [checkpointId: string]; result: Api<"scanAndRemapConcatRenderArtifacts"> };
  "render-temp:analyze-artifacts": { args: []; result: Api<"analyzeTemporaryArtifacts"> };
  "render-temp:execute-artifact-actions": {
    args: [request: ExecuteTemporaryArtifactActionsRequest];
    result: Api<"executeTemporaryArtifactActions">;
  };
  "concat:discard-resume": { args: [checkpointId: string]; result: Api<"discardConcatRenderResume"> };
  "concat:remap-resume": { args: [request: RenderCheckpointRemapRequest]; result: Api<"remapConcatRenderResume"> };
  "concat:discard-video-master": { args: []; result: Api<"discardConcatVideoMaster"> };
  "concat:resume": { args: [checkpointId: string]; result: Api<"resumeConcatRender"> };
  "concat:cancel": { args: []; result: Api<"cancelConcatRender"> };
  "concat:reveal": { args: [jobId: string]; result: Api<"revealConcatOutput"> };
  "concat:play": { args: [jobId: string]; result: Api<"playConcatOutput"> };
  "output-history:copy-path": { args: [jobId: string]; result: Api<"copyPreviewOutputPath"> };
  "output-history:get": { args: []; result: Api<"getPreviewOutputHistory"> };
  "output-history:choose-existing": { args: []; result: Api<"chooseExistingPreviewOutputs"> };
  "output-history:remove-record": { args: [jobId: string]; result: Api<"removePreviewOutputRecord"> };
  "output-history:confirm-identity": { args: [jobId: string]; result: Api<"confirmPreviewOutputIdentity"> };
  "intro:analyze": {
    args: [assetIds: string[], maxDurationMs: number, maxSegmentDurationMs: number];
    result: Api<"analyzeIntro">;
  };
  "intro:cancel-analysis": { args: []; result: Api<"cancelIntroAnalysis"> };
  "ai:get-settings": { args: []; result: Api<"getAiSettings"> };
  "ai:save-account": { args: [input: AiAccountSaveInput]; result: Api<"saveAiAccount"> };
  "ai:save-gemini-review": { args: [input: GeminiReviewSettingsUpdate]; result: Api<"saveGeminiReviewSettings"> };
  "ai:set-active-account": { args: [accountId: string]; result: Api<"setActiveAiAccount"> };
  "ai:remove-account": { args: [accountId: string]; result: Api<"removeAiAccount"> };
  "ai:test-account": { args: [accountId: string]; result: Api<"testAiAccount"> };
  "translation:get-settings": { args: []; result: Api<"getTranslationSettings"> };
  "translation:update-settings": {
    args: [update: TranslationSettingsUpdate];
    result: Api<"updateTranslationSettings">;
  };
  "translation:test-google": { args: []; result: Api<"testGoogleTranslation"> };
  "ai:transcribe-voice-input": { args: [request: VoiceInputRequest]; result: Api<"transcribeVoiceInput"> };
  "project:set-ai-story-context": { args: [context: AiStoryContext]; result: Api<"setAiStoryContext"> };
  "publish:get-assets": { args: []; result: Api<"getAiPublishAssets"> };
  "publish:set-assets": { args: [assets: AiPublishAssets]; result: Api<"setAiPublishAssets"> };
  "publish:generate": { args: [options: AiPublishGenerationOptions]; result: Api<"generateAiPublishAssets"> };
  "publish:cancel": { args: []; result: Api<"cancelAiPublishAssets"> };
  "publish:thumbnail:choose-output": { args: [format?: "jpg" | "png"]; result: Api<"choosePublishThumbnailOutput"> };
  "publish:thumbnail:choose-import": { args: []; result: Api<"choosePublishThumbnailImport"> };
  "youtube:thumbnail:authorize-candidate": {
    args: [candidateId: unknown];
    result: Api<"authorizeYoutubeThumbnailCandidate">;
  };
  "publish:thumbnail:render": { args: [request: ThumbnailRenderRequest]; result: Api<"renderPublishThumbnail"> };
  "external-player:get-settings": { args: []; result: Api<"getExternalPlayerSettings"> };
  "external-player:update-settings": {
    args: [update: ExternalPlayerSettingsUpdate];
    result: Api<"updateExternalPlayerSettings">;
  };
  "external-player:choose-custom": { args: []; result: Api<"chooseCustomPlayer"> };
  "external-player:remove-custom": { args: [playerId: ExternalPlayerId]; result: Api<"removeCustomPlayer"> };
  "external-player:open": { args: [assetId: string, target: ExternalMediaTarget]; result: Api<"openExternalMedia"> };
  "bgm:choose-files": { args: []; result: Api<"chooseBgmFiles"> };
  "bgm:add-youtube-references": { args: [urls: string[]]; result: Api<"addBgmYoutubeReferences"> };
  "bgm:resolve-reference": { args: [trackId: string, rightsConfirmed: boolean]; result: Api<"resolveBgmReference"> };
  "bgm:sequence": { args: []; result: Api<"sequenceBgmTracks"> };
  "project:set-source-audio-volume": { args: [volumePercent: number]; result: Api<"setSourceAudioVolume"> };
  "bgm:update": { args: [track: BgmTrack]; result: Api<"updateBgmTrack"> };
  "bgm:remove": { args: [trackId: string]; result: Api<"removeBgmTrack"> };
  "bgm:move": { args: [trackId: string, toIndex: number]; result: Api<"moveBgmTrack"> };
  "bgm:play": { args: [trackId: string]; result: Api<"playBgmTrack"> };
  "bgm:reveal": { args: [trackId: string]; result: Api<"revealBgmTrack"> };
  "bgm:copy-path": { args: [trackId: string]; result: Api<"copyBgmTrackPath"> };
  "bgm:open-youtube-audio-library": { args: []; result: Api<"openYoutubeAudioLibrary"> };
  "bgm:ai-suggest": { args: [request: MusicSuggestionRequest]; result: Api<"generateMusicSuggestions"> };
  "bgm:ai-suggest-cancel": { args: []; result: Api<"cancelMusicSuggestions"> };
  "bgm:open-suggestion": { args: [url: string]; result: Api<"openMusicSuggestion"> };
  "subtitle:set-cues": { args: [cues: SubtitleCue[], expectedToken?: string]; result: Api<"setSubtitleCues"> };
  "subtitle:analysis-video:get": { args: []; result: Api<"getSubtitleAnalysisVideo"> };
  "subtitle:analysis-video:choose": { args: []; result: Api<"chooseSubtitleAnalysisVideo"> };
  "subtitle:visual-preflight": {
    args: [options: SubtitleVisualAnalysisOptions];
    result: Api<"getSubtitleVisualPreflight">;
  };
  "subtitle:workspace:get": { args: []; result: Api<"getStandaloneSubtitleWorkspace"> };
  "subtitle:workspace:import-srt": { args: []; result: Api<"importStandaloneSubtitleWorkspaceFromSrt"> };
  "subtitle:project-ai-check:prepare": { args: []; result: Api<"prepareProjectSubtitleAiCheck"> };
  "subtitle:workspace:save": {
    args: [id: string, cues: SubtitleCue[]];
    result: Api<"saveStandaloneSubtitleWorkspace">;
  };
  "subtitle:workspace:export": { args: [id: string, token: string]; result: Api<"exportStandaloneSubtitleWorkspace"> };
  "subtitle:workspace:frame": { args: [id: string, timestampMs: number]; result: Api<"getSubtitleEvidenceFrame"> };
  "subtitle:ai-check:get": { args: []; result: Api<"getSubtitleAiCheckJob"> };
  "subtitle:ai-check:start": { args: [request: SubtitleAiCheckRequest]; result: Api<"startSubtitleAiCheck"> };
  "subtitle:ai-check:pause": { args: []; result: Api<"pauseSubtitleAiCheck"> };
  "subtitle:ai-check:stop": { args: []; result: Api<"stopSubtitleAiCheck"> };
  "subtitle:ai-check:resume": { args: []; result: Api<"resumeSubtitleAiCheck"> };
  "subtitle:ai-check:action": { args: [action: SubtitleAiCheckAction]; result: Api<"applySubtitleAiCheckAction"> };
  "subtitle:visual-job:start": {
    args: [options: SubtitleVisualAnalysisOptions];
    result: Api<"startSubtitleVisualAnalysis">;
  };
  "subtitle:visual-job:pause": { args: []; result: Api<"pauseSubtitleVisualAnalysis"> };
  "subtitle:visual-job:cancel": { args: []; result: Api<"cancelSubtitleVisualAnalysis"> };
  "subtitle:visual-job:resume": { args: []; result: Api<"resumeSubtitleVisualAnalysis"> };
  "subtitle:visual-cue:regenerate": {
    args: [request: SubtitleVisualCueRegenerateRequest];
    result: Api<"regenerateSubtitleVisualCue">;
  };
  "subtitle:ai-generate": { args: [options: AiSubtitleGenerationOptions]; result: Api<"generateAiSubtitles"> };
  "subtitle:ai-cancel": { args: []; result: Api<"cancelAiSubtitles"> };
  "subtitle:material-analyze": {
    args: [request: MaterialSubtitleAnalysisRequest];
    result: Api<"analyzeMaterialForSubtitles">;
  };
  "subtitle:material-cancel": { args: []; result: Api<"cancelMaterialSubtitleAnalysis"> };
  "subtitle:build-intro-preview": { args: [includeBgm?: boolean]; result: Api<"buildSubtitleIntroPreview"> };
  "subtitle:cancel-intro-preview": { args: []; result: Api<"cancelSubtitleIntroPreview"> };
  "subtitle:choose-input": { args: []; result: Api<"chooseSubtitleInput"> };
  "subtitle:choose-output": { args: [suggestedName: string]; result: Api<"chooseSubtitleOutput"> };
  "subtitle:export": { args: [token: string, scopes?: SubtitleTimelineScope[]]; result: Api<"exportSubtitles"> };
  "subtitle:save-ai-draft": {
    args: [token: string, scopes?: SubtitleTimelineScope[]];
    result: Api<"saveSubtitleAiDraft">;
  };
  "subtitle:promote-ai-draft": {
    args: [token: string, choice: "BACKUP" | "OVERWRITE" | "CANCEL"];
    result: Api<"promoteSubtitleAiDraft">;
  };
  "subtitle:cancel-export": { args: []; result: Api<"cancelSubtitleExport"> };
  "youtube:get-settings": { args: []; result: Api<"getYoutubeSettings"> };
  "youtube:update-settings": { args: [update: YoutubeSettingsUpdate]; result: Api<"updateYoutubeSettings"> };
  "youtube:choose-oauth-client": { args: []; result: Api<"chooseYoutubeOAuthClient"> };
  "youtube:connect": { args: []; result: Api<"connectYoutube"> };
  "youtube:cancel-connect": { args: []; result: Api<"cancelYoutubeConnect"> };
  "youtube:disconnect": { args: []; result: Api<"disconnectYoutube"> };
  "youtube:upload": { args: [request: YoutubeUploadRequest]; result: Api<"uploadYoutubeVideo"> };
  "youtube:cancel-upload": { args: []; result: Api<"cancelYoutubeUpload"> };
  "youtube:retry-thumbnail": { args: [videoId: string, thumbnailToken: string]; result: Api<"retryYoutubeThumbnail"> };
  "youtube:open-video": { args: [videoId: string]; result: Api<"openYoutubeVideo"> };
  "youtube:prepare-chrome-handoff": { args: [jobId: string]; result: Api<"prepareYoutubeChromeHandoff"> };
  "platform-upload:open": { args: [jobId: string, platform: BrowserUploadPlatform]; result: Api<"openPlatformUpload"> };
  "platform-upload:open-portal": { args: [platform: BrowserUploadPlatform]; result: Api<"openPlatformPortal"> };
  "app:update-check": { args: []; result: Api<"checkAppUpdate"> };
  "app:update-download": { args: []; result: Api<"downloadAppUpdate"> };
  "app:update-prepare": { args: []; result: Api<"prepareAppUpdate"> };
  "app:update-arm": { args: []; result: Api<"armAppUpdate"> };
  "app:update-disarm": { args: []; result: Api<"disarmAppUpdate"> };
  "app:update-apply-page": { args: []; result: Api<"applyAppUpdatePage"> };
  "app:update-open-release": { args: []; result: Api<"openAppUpdateRelease"> };
  "app:update-show-archive": { args: []; result: Api<"showAppUpdateArchive"> };
}

export type IpcChannel = keyof IpcInvokeContract;
export type IpcArgs<C extends IpcChannel> = IpcInvokeContract[C]["args"];
export type IpcResult<C extends IpcChannel> = IpcInvokeContract[C]["result"];

export const IPC_CHANNELS = {
  "ai:models:refresh": "handle",
  "ai:vision:test": "handle",
  "app:get-info": "handle",
  "power-action:get-status": "handle",
  "power-action:cancel": "handle",
  "power-action:dismiss": "handle",
  "voice-model:get-status": "handle",
  "voice-model:install": "handle",
  "agent-control:get-status": "handle",
  "agent-control:set-enabled": "handle",
  "remote-control:get-status": "handle",
  "remote-control:enable": "handle",
  "remote-control:disable": "handle",
  "remote-control:rotate-pairing": "handle",
  "remote-control:set-remember": "handle",
  "preferences:get": "handle",
  "background:get-jobs": "handle",
  "preferences:update": "handle",
  "render-temp:choose": "handle",
  "render-temp:validate": "handle",
  "render-temp:list": "handle",
  "render-temp:choose-location": "handle",
  "render-temp:set-locations": "handle",
  "render-temp:reveal": "handle",
  "render-temp:reveal-registered": "handle",
  "project:get": "handle",
  "project:history-state": "handle",
  "project:undo": "project",
  "project:redo": "project",
  "project:get-file-state": "handle",
  "project:save": "project",
  "project:save-as": "handle",
  "project:new": "handle",
  "project:open": "handle",
  "project:open-backup": "handle",
  "source:choose-files": "handle",
  "source:import-dropped": "handle",
  "source:list-missing": "handle",
  "source:relink": "handle",
  "source:choose-folder": "handle",
  "intro:choose-files": "handle",
  "source:cancel-import": "handle",
  "main:remove-asset": "project",
  "main:restore-asset": "project",
  "intro:set-segments": "project",
  "intro:set-target-duration": "project",
  "intro:set-segment-max-duration": "project",
  "project:set-color-settings": "project",
  "project:set-watermark-settings": "project",
  "project:set-shorts-framing": "project",
  "intro:remove-segment": "project",
  "intro:restore-segment": "project",
  "source:set-preview-range": "project",
  "source:set-image-duration": "project",
  "source:set-photo-sound": "project",
  "project:set-photo-sound-delay": "project",
  "photo-sound:get-state": "handle",
  "photo-sound:choose": "handle",
  "photo-sound:use-default": "handle",
  "source:set-dub-with-bgm": "project",
  "main:set-audio-gates": "project",
  "main:set-start-cue": "project",
  "main:preview-start-card": "handle",
  "main:add-media-insertion": "project",
  "main:update-media-insertion": "project",
  "insertion-audio:set": "project",
  "main:remove-media-insertion": "project",
  "main:move-media-insertion": "project",
  "source:set-volume-segments": "project",
  "main:set-exclusion-ranges": "project",
  "main:set-zoom-segments": "project",
  "project:place-asset": "project",
  "project:copy-asset": "project",
  "project:move-asset": "project",
  "project:set-timeline-transition": "project",
  "subtitle:force-re-review": "project",
  "source:metadata": "handle",
  "project:set-sort": "project",
  "preview:ensure": "project",
  "preview:cancel": "handle",
  "preview:ensure-clip": "project",
  "preview:cancel-clip": "handle",
  "preview:ensure-intro-thumbnail": "project",
  "audio-preview:create": "project",
  "audio-preview:cancel": "handle",
  "concat:choose-output": "handle",
  "concat:prepare-output": "handle",
  "concat:estimate": "project",
  "render-hardware:get": "handle",
  "render-benchmark:run": "handle",
  "concat:start": "handle",
  "remote-control:prepare-render": "handle",
  "remote-control:clear-prepared-render": "handle",
  "concat:resume-offer": "project",
  "concat:latest-diagnostic-log": "handle",
  "concat:analyze-resume": "project",
  "concat:analyze-resume-storage": "project",
  "concat:execute-resume-storage-plan": "handle",
  "concat:scan-remap-artifacts": "handle",
  "render-temp:analyze-artifacts": "project",
  "render-temp:execute-artifact-actions": "handle",
  "concat:discard-resume": "handle",
  "concat:remap-resume": "handle",
  "concat:discard-video-master": "handle",
  "concat:resume": "handle",
  "concat:cancel": "handle",
  "concat:reveal": "handle",
  "concat:play": "handle",
  "output-history:copy-path": "handle",
  "output-history:get": "handle",
  "output-history:choose-existing": "handle",
  "output-history:remove-record": "handle",
  "output-history:confirm-identity": "handle",
  "intro:analyze": "project",
  "intro:cancel-analysis": "handle",
  "ai:get-settings": "handle",
  "ai:save-account": "handle",
  "ai:save-gemini-review": "handle",
  "ai:set-active-account": "handle",
  "ai:remove-account": "handle",
  "ai:test-account": "handle",
  "translation:get-settings": "handle",
  "translation:update-settings": "handle",
  "translation:test-google": "handle",
  "ai:transcribe-voice-input": "project",
  "project:set-ai-story-context": "project",
  "publish:get-assets": "handle",
  "publish:set-assets": "project",
  "publish:generate": "project",
  "publish:cancel": "handle",
  "publish:thumbnail:choose-output": "handle",
  "publish:thumbnail:choose-import": "handle",
  "youtube:thumbnail:authorize-candidate": "handle",
  "publish:thumbnail:render": "project",
  "external-player:get-settings": "handle",
  "external-player:update-settings": "handle",
  "external-player:choose-custom": "handle",
  "external-player:remove-custom": "handle",
  "external-player:open": "handle",
  "bgm:choose-files": "handle",
  "bgm:add-youtube-references": "handle",
  "bgm:resolve-reference": "handle",
  "bgm:sequence": "project",
  "project:set-source-audio-volume": "project",
  "bgm:update": "project",
  "bgm:remove": "project",
  "bgm:move": "project",
  "bgm:play": "handle",
  "bgm:reveal": "handle",
  "bgm:copy-path": "handle",
  "bgm:open-youtube-audio-library": "handle",
  "bgm:ai-suggest": "project",
  "bgm:ai-suggest-cancel": "handle",
  "bgm:open-suggestion": "handle",
  "subtitle:set-cues": "project",
  "subtitle:analysis-video:get": "handle",
  "subtitle:analysis-video:choose": "handle",
  "subtitle:visual-preflight": "handle",
  "subtitle:workspace:get": "handle",
  "subtitle:workspace:import-srt": "handle",
  "subtitle:project-ai-check:prepare": "handle",
  "subtitle:workspace:save": "handle",
  "subtitle:workspace:export": "handle",
  "subtitle:workspace:frame": "handle",
  "subtitle:ai-check:get": "handle",
  "subtitle:ai-check:start": "handle",
  "subtitle:ai-check:pause": "handle",
  "subtitle:ai-check:stop": "project",
  "subtitle:ai-check:resume": "handle",
  "subtitle:ai-check:action": "handle",
  "subtitle:visual-job:start": "handle",
  "subtitle:visual-job:pause": "handle",
  "subtitle:visual-job:cancel": "project",
  "subtitle:visual-job:resume": "handle",
  "subtitle:visual-cue:regenerate": "handle",
  "subtitle:ai-generate": "project",
  "subtitle:ai-cancel": "handle",
  "subtitle:material-analyze": "project",
  "subtitle:material-cancel": "handle",
  "subtitle:build-intro-preview": "project",
  "subtitle:cancel-intro-preview": "handle",
  "subtitle:choose-input": "project",
  "subtitle:choose-output": "handle",
  "subtitle:export": "handle",
  "subtitle:save-ai-draft": "handle",
  "subtitle:promote-ai-draft": "handle",
  "subtitle:cancel-export": "handle",
  "youtube:get-settings": "handle",
  "youtube:update-settings": "handle",
  "youtube:choose-oauth-client": "handle",
  "youtube:connect": "handle",
  "youtube:cancel-connect": "handle",
  "youtube:disconnect": "handle",
  "youtube:upload": "handle",
  "youtube:cancel-upload": "handle",
  "youtube:retry-thumbnail": "handle",
  "youtube:open-video": "handle",
  "youtube:prepare-chrome-handoff": "handle",
  "platform-upload:open": "handle",
  "platform-upload:open-portal": "handle",
  "app:update-check": "handle",
  "app:update-download": "handle",
  "app:update-prepare": "handle",
  "app:update-arm": "handle",
  "app:update-disarm": "handle",
  "app:update-apply-page": "handle",
  "app:update-open-release": "handle",
  "app:update-show-archive": "handle",
} as const satisfies Record<IpcChannel, "handle" | "project">;

export type IpcProjectChannel = {
  [C in IpcChannel]: (typeof IPC_CHANNELS)[C] extends "project" ? C : never;
}[IpcChannel];
export type IpcPlainChannel = Exclude<IpcChannel, IpcProjectChannel>;

/** Main -> renderer events. Each entry is the argument tuple passed to `webContents.send`. */
export interface IpcEventContract {
  "project:changed": [event: ProjectChangedEvent];
  "agent-control:status": [status: AgentControlStatus];
  "remote-control:status": [status: RemoteControlStatus];
  "background:jobs": [jobs: BackgroundJobSnapshot[]];
  "import:progress": [progress: ImportProgress];
  "concat:progress": [progress: ConcatRenderProgress];
  "intro:analysis-progress": [progress: IntroAnalysisProgress];
  "publish:progress": [progress: PublishProgress];
  "subtitle:visual-job:progress": [progress: SubtitleVisualAnalysisProgress];
  "subtitle:ai-check:progress": [progress: SubtitleAiCheckProgress];
  "ai:analysis-progress": [progress: AiAnalysisProgress];
  "subtitle:preview-progress": [progress: ConcatRenderProgress];
  "youtube:upload-progress": [progress: YoutubeUploadProgress];
  "power-action:status": [status: PostSuccessPowerStatus];
  "app:close-requested": [];
}
export type IpcEventChannel = keyof IpcEventContract;

export const IPC_EVENT_CHANNELS = {
  "project:changed": true,
  "agent-control:status": true,
  "remote-control:status": true,
  "background:jobs": true,
  "import:progress": true,
  "concat:progress": true,
  "intro:analysis-progress": true,
  "publish:progress": true,
  "subtitle:visual-job:progress": true,
  "subtitle:ai-check:progress": true,
  "ai:analysis-progress": true,
  "subtitle:preview-progress": true,
  "youtube:upload-progress": true,
  "power-action:status": true,
  "app:close-requested": true,
} as const satisfies Record<IpcEventChannel, true>;

/** Renderer -> main messages that expect no reply. */
export interface IpcSendContract {
  "app:confirm-close": [];
  "app:move-cursor-to-safe-action": [rect: { x: number; y: number; width: number; height: number }];
}
export type IpcSendChannel = keyof IpcSendContract;

export const IPC_SEND_CHANNELS = {
  "app:confirm-close": true,
  "app:move-cursor-to-safe-action": true,
} as const satisfies Record<IpcSendChannel, true>;
