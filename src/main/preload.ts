import { contextBridge, ipcRenderer, webFrame } from "electron";
import type {
  AppApi,
  AiAccountSaveInput,
  AiAnalysisProgress,
  BackgroundJobSnapshot,
  ProjectChangedEvent,
  AiStoryContext,
  AudioTrackGates,
  AiPublishGenerationOptions,
  AiSubtitleGenerationOptions,
  MaterialSubtitleAnalysisRequest,
  SubtitleVisualAnalysisOptions,
  SubtitleVisualCueRegenerateRequest,
  SubtitleVisualAnalysisProgress,
  SubtitleAiCheckAction,
  SubtitleAiCheckProgress,
  SubtitleAiCheckRequest,
  ConcatRenderProgress,
  ConcatRenderRequest,
  AudioPreviewRequest,
  ConcatRenderEstimateRequest,
  ExternalMediaTarget,
  ExternalPlayerId,
  ExternalPlayerSettingsUpdate,
  GeminiReviewSettingsUpdate,
  BgmTrack,
  MusicSuggestionRequest,
  BrowserUploadPlatform,
  IntroSuggestion,
  InsertionAudioScope,
  InsertionAudioSettings,
  MainExclusionRange,
  MainStartCueSettings,
  ZoomSegment,
  PlacementRequest,
  ProjectColorSettings,
  WatermarkSettings,
  SubtitleCue,
  SubtitleTimelineScope,
  VolumeSegment,
  ImportProgress,
  IntroAnalysisProgress,
  PreviewVariant,
  SortMode,
  YoutubeSettingsUpdate,
  YoutubeUploadProgress,
  YoutubeUploadRequest,
  UserPreferencesUpdate,
  TranslationSettingsUpdate,
  VoiceInputRequest,
  ThumbnailRenderRequest,
  TransitionDurationSec,
  PublishProgress,
  RemoteControlStatus,
  PostSuccessPowerStatus,
  RenderTempLocationConfig,
  RenderTempLocationStatus,
  ExecuteResumeStoragePlanRequest,
  ExecuteTemporaryArtifactActionsRequest,
} from "../shared/domain";

const api: AppApi & {
  listRenderTempLocations(): Promise<RenderTempLocationStatus[]>;
  chooseRenderTempLocation(): Promise<{
    path: string;
    volume: string;
    freeBytes: number;
    capacityBytes: number;
  } | null>;
  setRenderTempLocations(locations: RenderTempLocationConfig[]): Promise<RenderTempLocationConfig[]>;
} = {
  setUiZoomFactor: (factor) => {
    if (Number.isFinite(factor) && factor >= 0.75 && factor <= 2) webFrame.setZoomFactor(factor);
  },
  getAppInfo: () => ipcRenderer.invoke("app:get-info"),
  checkAppUpdate: () => ipcRenderer.invoke("app:update-check"),
  downloadAppUpdate: () => ipcRenderer.invoke("app:update-download"),
  prepareAppUpdate: () => ipcRenderer.invoke("app:update-prepare"),
  armAppUpdate: () => ipcRenderer.invoke("app:update-arm"),
  disarmAppUpdate: () => ipcRenderer.invoke("app:update-disarm"),
  openAppUpdateRelease: () => ipcRenderer.invoke("app:update-open-release"),
  showAppUpdateArchive: () => ipcRenderer.invoke("app:update-show-archive"),
  getRemoteControlStatus: () => ipcRenderer.invoke("remote-control:get-status"),
  enableRemoteControl: () => ipcRenderer.invoke("remote-control:enable"),
  disableRemoteControl: () => ipcRenderer.invoke("remote-control:disable"),
  rotateRemotePairing: () => ipcRenderer.invoke("remote-control:rotate-pairing"),
  getPostSuccessPowerStatus: () => ipcRenderer.invoke("power-action:get-status"),
  cancelPostSuccessPower: () => ipcRenderer.invoke("power-action:cancel"),
  onPostSuccessPowerStatus: (callback: (status: PostSuccessPowerStatus) => void) => {
    ipcRenderer.on("power-action:status", (_event, status: PostSuccessPowerStatus) => callback(status));
  },
  clearPostSuccessPowerStatusListeners: () => ipcRenderer.removeAllListeners("power-action:status"),
  prepareRemoteRender: (request: ConcatRenderRequest) => ipcRenderer.invoke("remote-control:prepare-render", request),
  clearRemotePreparedRender: () => ipcRenderer.invoke("remote-control:clear-prepared-render"),
  onRemoteControlStatus: (callback: (status: RemoteControlStatus) => void) => {
    ipcRenderer.on("remote-control:status", (_event, status: RemoteControlStatus) => callback(status));
  },
  clearRemoteControlStatusListeners: () => ipcRenderer.removeAllListeners("remote-control:status"),
  confirmAppClose: () => ipcRenderer.send("app:confirm-close"),
  moveCursorToSafeAction: (rect) => ipcRenderer.send("app:move-cursor-to-safe-action", rect),
  onAppCloseRequested: (callback: () => void) => {
    ipcRenderer.on("app:close-requested", () => callback());
  },
  clearAppCloseRequestedListeners: () => ipcRenderer.removeAllListeners("app:close-requested"),
  getUserPreferences: () => ipcRenderer.invoke("preferences:get"),
  getBackgroundJobs: () => ipcRenderer.invoke("background:get-jobs"),
  onBackgroundJobs: (callback: (jobs: BackgroundJobSnapshot[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, jobs: BackgroundJobSnapshot[]) => callback(jobs);
    ipcRenderer.on("background:jobs", handler);
    return () => {
      ipcRenderer.removeListener("background:jobs", handler);
    };
  },
  onProjectChanged: (callback: (event: ProjectChangedEvent) => void) => {
    ipcRenderer.on("project:changed", (_event, change: ProjectChangedEvent) => callback(change));
  },
  clearProjectChangedListeners: () => ipcRenderer.removeAllListeners("project:changed"),
  updateUserPreferences: (update: UserPreferencesUpdate) => ipcRenderer.invoke("preferences:update", update),
  getProject: () => ipcRenderer.invoke("project:get"),
  getProjectHistoryState: () => ipcRenderer.invoke("project:history-state"),
  undoProject: () => ipcRenderer.invoke("project:undo"),
  redoProject: () => ipcRenderer.invoke("project:redo"),
  chooseFiles: () => ipcRenderer.invoke("source:choose-files"),
  chooseFolder: () => ipcRenderer.invoke("source:choose-folder"),
  chooseIntroFiles: () => ipcRenderer.invoke("intro:choose-files"),
  cancelImport: () => ipcRenderer.invoke("source:cancel-import"),
  getProjectFileState: () => ipcRenderer.invoke("project:get-file-state"),
  saveProject: () => ipcRenderer.invoke("project:save"),
  saveProjectAs: () => ipcRenderer.invoke("project:save-as"),
  openProject: () => ipcRenderer.invoke("project:open"),
  newProject: () => ipcRenderer.invoke("project:new"),
  removeMainAsset: (assetId: string) => ipcRenderer.invoke("main:remove-asset", assetId),
  restoreMainAsset: (assetId: string) => ipcRenderer.invoke("main:restore-asset", assetId),
  setIntroSegments: (segments: IntroSuggestion[]) => ipcRenderer.invoke("intro:set-segments", segments),
  setIntroTargetDuration: (durationMs: number) => ipcRenderer.invoke("intro:set-target-duration", durationMs),
  setIntroSegmentMaxDuration: (durationMs: number) => ipcRenderer.invoke("intro:set-segment-max-duration", durationMs),
  setProjectColorSettings: (settings: ProjectColorSettings) =>
    ipcRenderer.invoke("project:set-color-settings", settings),
  setWatermarkSettings: (settings: WatermarkSettings) => ipcRenderer.invoke("project:set-watermark-settings", settings),
  removeIntroSegment: (segmentId: string) => ipcRenderer.invoke("intro:remove-segment", segmentId),
  restoreIntroSegment: (segmentId: string) => ipcRenderer.invoke("intro:restore-segment", segmentId),
  setPreviewRange: (assetId, range) => ipcRenderer.invoke("source:set-preview-range", assetId, range.inMs, range.outMs),
  setImageDuration: (assetId: string, durationMs: number) =>
    ipcRenderer.invoke("source:set-image-duration", assetId, durationMs),
  setPhotoSoundEnabled: (assetId: string, enabled: boolean) =>
    ipcRenderer.invoke("source:set-photo-sound", assetId, enabled),
  setDubWithBgm: (assetId: string, enabled: boolean) => ipcRenderer.invoke("source:set-dub-with-bgm", assetId, enabled),
  setMainAudioGates: (assetId: string, gates: AudioTrackGates) =>
    ipcRenderer.invoke("main:set-audio-gates", assetId, gates),
  setMainStartCue: (settings: MainStartCueSettings) => ipcRenderer.invoke("main:set-start-cue", settings),
  addMediaInsertion: (anchorVideoAssetId, insertedAssetId, atMs, sourceRange) =>
    ipcRenderer.invoke("main:add-media-insertion", anchorVideoAssetId, insertedAssetId, atMs, sourceRange),
  updateMediaInsertion: (insertionId, atMs, sourceRange) =>
    ipcRenderer.invoke("main:update-media-insertion", insertionId, atMs, sourceRange),
  setInsertionAudio: (scope: InsertionAudioScope, instanceId: string, settings: InsertionAudioSettings) =>
    ipcRenderer.invoke("insertion-audio:set", scope, instanceId, settings),
  removeMediaInsertion: (insertionId) => ipcRenderer.invoke("main:remove-media-insertion", insertionId),
  moveMediaInsertion: (insertionId, toIndex) => ipcRenderer.invoke("main:move-media-insertion", insertionId, toIndex),
  setVolumeSegments: (assetId: string, segments: VolumeSegment[]) =>
    ipcRenderer.invoke("source:set-volume-segments", assetId, segments),
  setMainExclusionRanges: (assetId: string, ranges: MainExclusionRange[]) =>
    ipcRenderer.invoke("main:set-exclusion-ranges", assetId, ranges),
  setZoomSegments: (assetId: string, segments: ZoomSegment[]) =>
    ipcRenderer.invoke("main:set-zoom-segments", assetId, segments),
  placeAsset: (assetId: string, placement: PlacementRequest) =>
    ipcRenderer.invoke("project:place-asset", assetId, placement),
  moveTimelineAsset: (assetId: string, toIndex: number) => ipcRenderer.invoke("project:move-asset", assetId, toIndex),
  setTimelineTransitionSeconds: (seconds: TransitionDurationSec) =>
    ipcRenderer.invoke("project:set-timeline-transition", seconds),
  forceSubtitleReReview: (scopes: SubtitleTimelineScope[]) => ipcRenderer.invoke("subtitle:force-re-review", scopes),
  setSortMode: (sortMode: SortMode) => ipcRenderer.invoke("project:set-sort", sortMode),
  ensureMetadata: (assetId: string) => ipcRenderer.invoke("source:metadata", assetId),
  ensurePreview: (assetId: string, variant: PreviewVariant) => ipcRenderer.invoke("preview:ensure", assetId, variant),
  ensureClipPreview: (assetId: string, inMs: number, outMs: number) =>
    ipcRenderer.invoke("preview:ensure-clip", assetId, inMs, outMs),
  ensureIntroThumbnail: (assetId: string, inMs: number, outMs: number) =>
    ipcRenderer.invoke("preview:ensure-intro-thumbnail", assetId, inMs, outMs),
  cancelPreview: (assetId: string, variant: PreviewVariant) => ipcRenderer.invoke("preview:cancel", assetId, variant),
  cancelClipPreview: (assetId: string, inMs: number, outMs: number) =>
    ipcRenderer.invoke("preview:cancel-clip", assetId, inMs, outMs),
  chooseConcatOutput: (suggestedName: string) => ipcRenderer.invoke("concat:choose-output", suggestedName),
  prepareConcatOutput: (suggestedName: string) => ipcRenderer.invoke("concat:prepare-output", suggestedName),
  estimateConcatRender: (request: ConcatRenderEstimateRequest) => ipcRenderer.invoke("concat:estimate", request),
  chooseRenderTemporaryFolder: () => ipcRenderer.invoke("render-temp:choose"),
  validateRenderTemporaryFolder: (targetPath: string) => ipcRenderer.invoke("render-temp:validate", targetPath),
  revealRenderTemporaryFolder: () => ipcRenderer.invoke("render-temp:reveal"),
  revealRegisteredRenderTempPath: (targetPath: string) =>
    ipcRenderer.invoke("render-temp:reveal-registered", targetPath),
  listRenderTempLocations: () => ipcRenderer.invoke("render-temp:list"),
  chooseRenderTempLocation: () => ipcRenderer.invoke("render-temp:choose-location"),
  setRenderTempLocations: (locations) => ipcRenderer.invoke("render-temp:set-locations", locations),
  getRenderHardwareCapabilities: (force = false) => ipcRenderer.invoke("render-hardware:get", force),
  runRenderPerformanceBenchmark: () => ipcRenderer.invoke("render-benchmark:run"),
  startConcatRender: (request: ConcatRenderRequest) => ipcRenderer.invoke("concat:start", request),
  createAudioPreview: (request: AudioPreviewRequest) => ipcRenderer.invoke("audio-preview:create", request),
  cancelAudioPreview: () => ipcRenderer.invoke("audio-preview:cancel"),
  getConcatRenderResumeOffer: () => ipcRenderer.invoke("concat:resume-offer"),
  analyzeConcatRenderResume: (checkpointId: string) => ipcRenderer.invoke("concat:analyze-resume", checkpointId),
  analyzeConcatRenderStorage: (checkpointId: string) =>
    ipcRenderer.invoke("concat:analyze-resume-storage", checkpointId),
  executeConcatRenderStoragePlan: (request: ExecuteResumeStoragePlanRequest) =>
    ipcRenderer.invoke("concat:execute-resume-storage-plan", request),
  scanAndRemapConcatRenderArtifacts: (checkpointId: string) =>
    ipcRenderer.invoke("concat:scan-remap-artifacts", checkpointId),
  analyzeTemporaryArtifacts: () => ipcRenderer.invoke("render-temp:analyze-artifacts"),
  executeTemporaryArtifactActions: (request: ExecuteTemporaryArtifactActionsRequest) =>
    ipcRenderer.invoke("render-temp:execute-artifact-actions", request),
  resumeConcatRender: (checkpointId: string) => ipcRenderer.invoke("concat:resume", checkpointId),
  discardConcatRenderResume: (checkpointId: string) => ipcRenderer.invoke("concat:discard-resume", checkpointId),
  remapConcatRenderResume: (request: import("../shared/domain").RenderCheckpointRemapRequest) =>
    ipcRenderer.invoke("concat:remap-resume", request),
  discardConcatVideoMaster: () => ipcRenderer.invoke("concat:discard-video-master"),
  cancelConcatRender: () => ipcRenderer.invoke("concat:cancel"),
  revealConcatOutput: (jobId: string) => ipcRenderer.invoke("concat:reveal", jobId),
  playConcatOutput: (jobId: string) => ipcRenderer.invoke("concat:play", jobId),
  copyPreviewOutputPath: (jobId: string) => ipcRenderer.invoke("output-history:copy-path", jobId),
  getPreviewOutputHistory: () => ipcRenderer.invoke("output-history:get"),
  chooseExistingPreviewOutputs: () => ipcRenderer.invoke("output-history:choose-existing"),
  removePreviewOutputRecord: (jobId: string) => ipcRenderer.invoke("output-history:remove-record", jobId),
  confirmPreviewOutputIdentity: (jobId: string) => ipcRenderer.invoke("output-history:confirm-identity", jobId),
  analyzeIntro: (assetIds: string[], maxDurationMs: number, maxSegmentDurationMs: number) =>
    ipcRenderer.invoke("intro:analyze", assetIds, maxDurationMs, maxSegmentDurationMs),
  cancelIntroAnalysis: () => ipcRenderer.invoke("intro:cancel-analysis"),
  getAiSettings: () => ipcRenderer.invoke("ai:get-settings"),
  saveAiAccount: (input: AiAccountSaveInput) => ipcRenderer.invoke("ai:save-account", input),
  saveGeminiReviewSettings: (input: GeminiReviewSettingsUpdate) => ipcRenderer.invoke("ai:save-gemini-review", input),
  setActiveAiAccount: (accountId: string) => ipcRenderer.invoke("ai:set-active-account", accountId),
  removeAiAccount: (accountId: string) => ipcRenderer.invoke("ai:remove-account", accountId),
  testAiAccount: (accountId: string) => ipcRenderer.invoke("ai:test-account", accountId),
  getTranslationSettings: () => ipcRenderer.invoke("translation:get-settings"),
  updateTranslationSettings: (update: TranslationSettingsUpdate) =>
    ipcRenderer.invoke("translation:update-settings", update),
  testGoogleTranslation: () => ipcRenderer.invoke("translation:test-google"),
  transcribeVoiceInput: (request: VoiceInputRequest) => ipcRenderer.invoke("ai:transcribe-voice-input", request),
  setAiStoryContext: (context: AiStoryContext) => ipcRenderer.invoke("project:set-ai-story-context", context),
  getAiPublishAssets: () => ipcRenderer.invoke("publish:get-assets"),
  setAiPublishAssets: (assets) => ipcRenderer.invoke("publish:set-assets", assets),
  generateAiPublishAssets: (options: AiPublishGenerationOptions) => ipcRenderer.invoke("publish:generate", options),
  cancelAiPublishAssets: () => ipcRenderer.invoke("publish:cancel"),
  choosePublishThumbnailOutput: (format: "jpg" | "png") =>
    ipcRenderer.invoke("publish:thumbnail:choose-output", format),
  choosePublishThumbnailImport: () => ipcRenderer.invoke("publish:thumbnail:choose-import"),
  renderPublishThumbnail: (request: ThumbnailRenderRequest) => ipcRenderer.invoke("publish:thumbnail:render", request),
  onPublishProgress: (callback: (progress: PublishProgress) => void) => {
    ipcRenderer.on("publish:progress", (_event, progress: PublishProgress) => callback(progress));
  },
  clearPublishProgressListeners: () => ipcRenderer.removeAllListeners("publish:progress"),
  generateAiSubtitles: (options: AiSubtitleGenerationOptions) => ipcRenderer.invoke("subtitle:ai-generate", options),
  getSubtitleAnalysisVideo: () => ipcRenderer.invoke("subtitle:analysis-video:get"),
  getSubtitleVisualPreflight: (options: SubtitleVisualAnalysisOptions) =>
    ipcRenderer.invoke("subtitle:visual-preflight", options),
  refreshAiModels: (provider: "OPENAI" | "GEMINI", accountId?: string) =>
    ipcRenderer.invoke("ai:models:refresh", provider, accountId),
  testAiVision: (provider: "OPENAI" | "GEMINI", accountId?: string, modelId?: string) =>
    ipcRenderer.invoke("ai:vision:test", provider, accountId, modelId),
  getStandaloneSubtitleWorkspace: () => ipcRenderer.invoke("subtitle:workspace:get"),
  importStandaloneSubtitleWorkspaceFromSrt: () => ipcRenderer.invoke("subtitle:workspace:import-srt"),
  saveStandaloneSubtitleWorkspace: (id: string, cues: SubtitleCue[]) =>
    ipcRenderer.invoke("subtitle:workspace:save", id, cues),
  exportStandaloneSubtitleWorkspace: (id: string, token: string) =>
    ipcRenderer.invoke("subtitle:workspace:export", id, token),
  getSubtitleEvidenceFrame: (id: string, time: number) => ipcRenderer.invoke("subtitle:workspace:frame", id, time),
  getSubtitleAiCheckJob: () => ipcRenderer.invoke("subtitle:ai-check:get"),
  prepareProjectSubtitleAiCheck: () => ipcRenderer.invoke("subtitle:project-ai-check:prepare"),
  startSubtitleAiCheck: (request: SubtitleAiCheckRequest) => ipcRenderer.invoke("subtitle:ai-check:start", request),
  pauseSubtitleAiCheck: () => ipcRenderer.invoke("subtitle:ai-check:pause"),
  resumeSubtitleAiCheck: () => ipcRenderer.invoke("subtitle:ai-check:resume"),
  stopSubtitleAiCheck: () => ipcRenderer.invoke("subtitle:ai-check:stop"),
  applySubtitleAiCheckAction: (action: SubtitleAiCheckAction) => ipcRenderer.invoke("subtitle:ai-check:action", action),
  onSubtitleAiCheckProgress: (callback: (progress: SubtitleAiCheckProgress) => void) => {
    ipcRenderer.on("subtitle:ai-check:progress", (_event, progress: SubtitleAiCheckProgress) => callback(progress));
  },
  clearSubtitleAiCheckProgressListeners: () => ipcRenderer.removeAllListeners("subtitle:ai-check:progress"),
  chooseSubtitleAnalysisVideo: () => ipcRenderer.invoke("subtitle:analysis-video:choose"),
  analyzeMaterialForSubtitles: (request: MaterialSubtitleAnalysisRequest) =>
    ipcRenderer.invoke("subtitle:material-analyze", request),
  cancelMaterialSubtitleAnalysis: () => ipcRenderer.invoke("subtitle:material-cancel"),
  startSubtitleVisualAnalysis: (options: SubtitleVisualAnalysisOptions) =>
    ipcRenderer.invoke("subtitle:visual-job:start", options),
  pauseSubtitleVisualAnalysis: () => ipcRenderer.invoke("subtitle:visual-job:pause"),
  resumeSubtitleVisualAnalysis: () => ipcRenderer.invoke("subtitle:visual-job:resume"),
  cancelSubtitleVisualAnalysis: () => ipcRenderer.invoke("subtitle:visual-job:cancel"),
  regenerateSubtitleVisualCue: (request: SubtitleVisualCueRegenerateRequest) =>
    ipcRenderer.invoke("subtitle:visual-cue:regenerate", request),
  onSubtitleVisualAnalysisProgress: (callback: (progress: SubtitleVisualAnalysisProgress) => void) => {
    ipcRenderer.on("subtitle:visual-job:progress", (_event, progress: SubtitleVisualAnalysisProgress) =>
      callback(progress),
    );
  },
  clearSubtitleVisualAnalysisProgressListeners: () => ipcRenderer.removeAllListeners("subtitle:visual-job:progress"),
  buildSubtitleIntroPreview: (includeBgm = false) => ipcRenderer.invoke("subtitle:build-intro-preview", includeBgm),
  cancelSubtitleIntroPreview: () => ipcRenderer.invoke("subtitle:cancel-intro-preview"),
  cancelAiSubtitles: () => ipcRenderer.invoke("subtitle:ai-cancel"),
  getExternalPlayerSettings: () => ipcRenderer.invoke("external-player:get-settings"),
  updateExternalPlayerSettings: (update: ExternalPlayerSettingsUpdate) =>
    ipcRenderer.invoke("external-player:update-settings", update),
  chooseCustomPlayer: () => ipcRenderer.invoke("external-player:choose-custom"),
  removeCustomPlayer: (playerId: ExternalPlayerId) => ipcRenderer.invoke("external-player:remove-custom", playerId),
  openExternalMedia: (assetId: string, target: ExternalMediaTarget) =>
    ipcRenderer.invoke("external-player:open", assetId, target),
  chooseBgmFiles: () => ipcRenderer.invoke("bgm:choose-files"),
  addBgmYoutubeReferences: (urls: string[]) => ipcRenderer.invoke("bgm:add-youtube-references", urls),
  resolveBgmReference: (trackId: string, rightsConfirmed: boolean) =>
    ipcRenderer.invoke("bgm:resolve-reference", trackId, rightsConfirmed),
  sequenceBgmTracks: () => ipcRenderer.invoke("bgm:sequence"),
  setSourceAudioVolume: (volumePercent: number) => ipcRenderer.invoke("project:set-source-audio-volume", volumePercent),
  updateBgmTrack: (track: BgmTrack) => ipcRenderer.invoke("bgm:update", track),
  removeBgmTrack: (trackId: string) => ipcRenderer.invoke("bgm:remove", trackId),
  moveBgmTrack: (trackId: string, toIndex: number) => ipcRenderer.invoke("bgm:move", trackId, toIndex),
  playBgmTrack: (trackId: string) => ipcRenderer.invoke("bgm:play", trackId),
  revealBgmTrack: (trackId: string) => ipcRenderer.invoke("bgm:reveal", trackId),
  copyBgmTrackPath: (trackId: string) => ipcRenderer.invoke("bgm:copy-path", trackId),
  openYoutubeAudioLibrary: () => ipcRenderer.invoke("bgm:open-youtube-audio-library"),
  generateMusicSuggestions: (request: MusicSuggestionRequest) => ipcRenderer.invoke("bgm:ai-suggest", request),
  cancelMusicSuggestions: () => ipcRenderer.invoke("bgm:ai-suggest-cancel"),
  openMusicSuggestion: (url: string) => ipcRenderer.invoke("bgm:open-suggestion", url),
  setSubtitleCues: (cues: SubtitleCue[], expectedToken?: string) =>
    ipcRenderer.invoke("subtitle:set-cues", cues, expectedToken),
  chooseSubtitleInput: () => ipcRenderer.invoke("subtitle:choose-input"),
  chooseSubtitleOutput: (suggestedName: string) => ipcRenderer.invoke("subtitle:choose-output", suggestedName),
  saveSubtitleAiDraft: (outputToken: string, scopes?: SubtitleTimelineScope[]) =>
    ipcRenderer.invoke("subtitle:save-ai-draft", outputToken, scopes),
  promoteSubtitleAiDraft: (outputToken: string, choice: "BACKUP" | "OVERWRITE" | "CANCEL") =>
    ipcRenderer.invoke("subtitle:promote-ai-draft", outputToken, choice),
  exportSubtitles: (outputToken: string, scopes?: SubtitleTimelineScope[]) =>
    ipcRenderer.invoke("subtitle:export", outputToken, scopes),
  cancelSubtitleExport: () => ipcRenderer.invoke("subtitle:cancel-export"),
  getYoutubeSettings: () => ipcRenderer.invoke("youtube:get-settings"),
  updateYoutubeSettings: (update: YoutubeSettingsUpdate) => ipcRenderer.invoke("youtube:update-settings", update),
  chooseYoutubeOAuthClient: () => ipcRenderer.invoke("youtube:choose-oauth-client"),
  connectYoutube: () => ipcRenderer.invoke("youtube:connect"),
  cancelYoutubeConnect: () => ipcRenderer.invoke("youtube:cancel-connect"),
  disconnectYoutube: () => ipcRenderer.invoke("youtube:disconnect"),
  uploadYoutubeVideo: (request: YoutubeUploadRequest) => ipcRenderer.invoke("youtube:upload", request),
  retryYoutubeThumbnail: (videoId: string, thumbnailPath: string) =>
    ipcRenderer.invoke("youtube:retry-thumbnail", videoId, thumbnailPath),
  cancelYoutubeUpload: () => ipcRenderer.invoke("youtube:cancel-upload"),
  openYoutubeVideo: (videoId: string) => ipcRenderer.invoke("youtube:open-video", videoId),
  prepareYoutubeChromeHandoff: (jobId: string) => ipcRenderer.invoke("youtube:prepare-chrome-handoff", jobId),
  openPlatformUpload: (jobId: string, platform: BrowserUploadPlatform) =>
    ipcRenderer.invoke("platform-upload:open", jobId, platform),
  openPlatformPortal: (platform: BrowserUploadPlatform) => ipcRenderer.invoke("platform-upload:open-portal", platform),
  onImportProgress: (callback: (progress: ImportProgress) => void) => {
    ipcRenderer.on("import:progress", (_event, progress: ImportProgress) => callback(progress));
  },
  clearImportProgressListeners: () => ipcRenderer.removeAllListeners("import:progress"),
  onConcatProgress: (callback: (progress: ConcatRenderProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: ConcatRenderProgress) => callback(progress);
    ipcRenderer.on("concat:progress", handler);
    return () => {
      ipcRenderer.removeListener("concat:progress", handler);
    };
  },
  onIntroAnalysisProgress: (callback: (progress: IntroAnalysisProgress) => void) => {
    ipcRenderer.on("intro:analysis-progress", (_event, progress: IntroAnalysisProgress) => callback(progress));
  },
  clearIntroAnalysisProgressListeners: () => ipcRenderer.removeAllListeners("intro:analysis-progress"),
  onAiAnalysisProgress: (callback: (progress: AiAnalysisProgress) => void) => {
    ipcRenderer.on("ai:analysis-progress", (_event, progress: AiAnalysisProgress) => callback(progress));
  },
  clearAiAnalysisProgressListeners: () => ipcRenderer.removeAllListeners("ai:analysis-progress"),
  onSubtitlePreviewProgress: (callback: (progress: ConcatRenderProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: ConcatRenderProgress) => callback(progress);
    ipcRenderer.on("subtitle:preview-progress", handler);
    return () => {
      ipcRenderer.removeListener("subtitle:preview-progress", handler);
    };
  },
  onYoutubeUploadProgress: (callback: (progress: YoutubeUploadProgress) => void) => {
    ipcRenderer.on("youtube:upload-progress", (_event, progress: YoutubeUploadProgress) => callback(progress));
  },
  clearYoutubeUploadProgressListeners: () => ipcRenderer.removeAllListeners("youtube:upload-progress"),
};

contextBridge.exposeInMainWorld("sourceApp", api);
