import { contextBridge, ipcRenderer, webFrame, webUtils } from "electron";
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
  AgentControlStatus,
  RemoteControlStatus,
  PostSuccessPowerStatus,
  RenderTempLocationConfig,
  RenderTempLocationStatus,
  ExecuteResumeStoragePlanRequest,
  ExecuteTemporaryArtifactActionsRequest,
} from "../shared/domain";
import type {
  IpcArgs,
  IpcChannel,
  IpcEventChannel,
  IpcEventContract,
  IpcResult,
  IpcSendChannel,
  IpcSendContract,
} from "../shared/ipc-contract";

/** Typed `ipcRenderer.invoke`: channel, arguments and result come from the shared IPC contract. */
const invoke = <C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResult<C>> =>
  ipcRenderer.invoke(channel, ...args);

/** Typed fire-and-forget `ipcRenderer.send`. */
const send = <C extends IpcSendChannel>(channel: C, ...args: IpcSendContract[C]): void =>
  ipcRenderer.send(channel, ...args);

/**
 * Registers one renderer listener and returns an unsubscribe for exactly that listener. `removeAllListeners` would
 * also drop listeners owned by other components or by a re-mounted effect, so it is never used for cleanup.
 */
function subscribe<E extends IpcEventChannel>(
  channel: E,
  callback: (...args: IpcEventContract[E]) => void,
): () => void {
  const handler = (_event: Electron.IpcRendererEvent, ...args: unknown[]) => callback(...(args as IpcEventContract[E]));
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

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
  getAppInfo: () => invoke("app:get-info"),
  checkAppUpdate: () => invoke("app:update-check"),
  downloadAppUpdate: () => invoke("app:update-download"),
  prepareAppUpdate: () => invoke("app:update-prepare"),
  armAppUpdate: () => invoke("app:update-arm"),
  disarmAppUpdate: () => invoke("app:update-disarm"),
  applyAppUpdatePage: () => invoke("app:update-apply-page"),
  openAppUpdateRelease: () => invoke("app:update-open-release"),
  showAppUpdateArchive: () => invoke("app:update-show-archive"),
  getAgentControlStatus: () => invoke("agent-control:get-status"),
  setAgentControlEnabled: (enabled: boolean) => invoke("agent-control:set-enabled", enabled),
  onAgentControlStatus: (callback: (status: AgentControlStatus) => void) => subscribe("agent-control:status", callback),
  getRemoteControlStatus: () => invoke("remote-control:get-status"),
  enableRemoteControl: () => invoke("remote-control:enable"),
  disableRemoteControl: () => invoke("remote-control:disable"),
  rotateRemotePairing: () => invoke("remote-control:rotate-pairing"),
  setRemoteControlRemember: (remember: boolean) => invoke("remote-control:set-remember", remember),
  getPostSuccessPowerStatus: () => invoke("power-action:get-status"),
  cancelPostSuccessPower: () => invoke("power-action:cancel"),
  getVoiceModelStatus: () => invoke("voice-model:get-status"),
  installVoiceModel: () => invoke("voice-model:install"),
  onPostSuccessPowerStatus: (callback: (status: PostSuccessPowerStatus) => void) =>
    subscribe("power-action:status", callback),
  clearPostSuccessPowerStatusListeners: () => ipcRenderer.removeAllListeners("power-action:status"),
  prepareRemoteRender: (request: ConcatRenderRequest) => invoke("remote-control:prepare-render", request),
  clearRemotePreparedRender: () => invoke("remote-control:clear-prepared-render"),
  onRemoteControlStatus: (callback: (status: RemoteControlStatus) => void) =>
    subscribe("remote-control:status", callback),
  clearRemoteControlStatusListeners: () => ipcRenderer.removeAllListeners("remote-control:status"),
  confirmAppClose: () => send("app:confirm-close"),
  moveCursorToSafeAction: (rect) => send("app:move-cursor-to-safe-action", rect),
  onAppCloseRequested: (callback: () => void) => subscribe("app:close-requested", callback),
  clearAppCloseRequestedListeners: () => ipcRenderer.removeAllListeners("app:close-requested"),
  getUserPreferences: () => invoke("preferences:get"),
  getBackgroundJobs: () => invoke("background:get-jobs"),
  onBackgroundJobs: (callback: (jobs: BackgroundJobSnapshot[]) => void) => subscribe("background:jobs", callback),
  onProjectChanged: (callback: (event: ProjectChangedEvent) => void) => subscribe("project:changed", callback),
  clearProjectChangedListeners: () => ipcRenderer.removeAllListeners("project:changed"),
  updateUserPreferences: (update: UserPreferencesUpdate) => invoke("preferences:update", update),
  getProject: () => invoke("project:get"),
  getProjectHistoryState: () => invoke("project:history-state"),
  undoProject: () => invoke("project:undo"),
  redoProject: () => invoke("project:redo"),
  chooseFiles: () => invoke("source:choose-files"),
  importDropped: (files: readonly File[]) =>
    invoke("source:import-dropped", files.map((file) => webUtils.getPathForFile(file)).filter(Boolean)),
  chooseFolder: () => invoke("source:choose-folder"),
  chooseIntroFiles: () => invoke("intro:choose-files"),
  cancelImport: () => invoke("source:cancel-import"),
  getProjectFileState: () => invoke("project:get-file-state"),
  saveProject: () => invoke("project:save"),
  saveProjectAs: () => invoke("project:save-as"),
  openProject: () => invoke("project:open"),
  listMissingMedia: () => invoke("source:list-missing"),
  relinkMedia: (mediaId) => invoke("source:relink", mediaId),
  openProjectBackup: () => invoke("project:open-backup"),
  newProject: () => invoke("project:new"),
  removeMainAsset: (assetId: string) => invoke("main:remove-asset", assetId),
  restoreMainAsset: (assetId: string) => invoke("main:restore-asset", assetId),
  setIntroSegments: (segments: IntroSuggestion[]) => invoke("intro:set-segments", segments),
  setIntroTargetDuration: (durationMs: number) => invoke("intro:set-target-duration", durationMs),
  setIntroSegmentMaxDuration: (durationMs: number) => invoke("intro:set-segment-max-duration", durationMs),
  setProjectColorSettings: (settings: ProjectColorSettings) => invoke("project:set-color-settings", settings),
  setWatermarkSettings: (settings: WatermarkSettings) => invoke("project:set-watermark-settings", settings),
  removeIntroSegment: (segmentId: string) => invoke("intro:remove-segment", segmentId),
  restoreIntroSegment: (segmentId: string) => invoke("intro:restore-segment", segmentId),
  setPreviewRange: (assetId, range) => invoke("source:set-preview-range", assetId, range.inMs, range.outMs),
  setImageDuration: (assetId: string, durationMs: number) => invoke("source:set-image-duration", assetId, durationMs),
  setPhotoSoundEnabled: (assetId: string, enabled: boolean) => invoke("source:set-photo-sound", assetId, enabled),
  getPhotoSoundState: () => invoke("photo-sound:get-state"),
  choosePhotoSound: () => invoke("photo-sound:choose"),
  useDefaultPhotoSound: () => invoke("photo-sound:use-default"),
  setDubWithBgm: (assetId: string, enabled: boolean) => invoke("source:set-dub-with-bgm", assetId, enabled),
  setMainAudioGates: (assetId: string, gates: AudioTrackGates) => invoke("main:set-audio-gates", assetId, gates),
  setMainStartCue: (settings: MainStartCueSettings) => invoke("main:set-start-cue", settings),
  addMediaInsertion: (anchorVideoAssetId, insertedAssetId, atMs, sourceRange) =>
    invoke("main:add-media-insertion", anchorVideoAssetId, insertedAssetId, atMs, sourceRange),
  updateMediaInsertion: (insertionId, atMs, sourceRange) =>
    invoke("main:update-media-insertion", insertionId, atMs, sourceRange),
  setInsertionAudio: (scope: InsertionAudioScope, instanceId: string, settings: InsertionAudioSettings) =>
    invoke("insertion-audio:set", scope, instanceId, settings),
  removeMediaInsertion: (insertionId) => invoke("main:remove-media-insertion", insertionId),
  moveMediaInsertion: (insertionId, toIndex) => invoke("main:move-media-insertion", insertionId, toIndex),
  setVolumeSegments: (assetId: string, segments: VolumeSegment[]) =>
    invoke("source:set-volume-segments", assetId, segments),
  setMainExclusionRanges: (assetId: string, ranges: MainExclusionRange[]) =>
    invoke("main:set-exclusion-ranges", assetId, ranges),
  setZoomSegments: (assetId: string, segments: ZoomSegment[]) => invoke("main:set-zoom-segments", assetId, segments),
  placeAsset: (assetId: string, placement: PlacementRequest) => invoke("project:place-asset", assetId, placement),
  moveTimelineAsset: (assetId: string, toIndex: number) => invoke("project:move-asset", assetId, toIndex),
  copyTimelineAsset: (assetId: string, splitAtMs?: number) => invoke("project:copy-asset", assetId, splitAtMs),
  setTimelineTransitionSeconds: (seconds: TransitionDurationSec) => invoke("project:set-timeline-transition", seconds),
  forceSubtitleReReview: (scopes: SubtitleTimelineScope[]) => invoke("subtitle:force-re-review", scopes),
  setSortMode: (sortMode: SortMode) => invoke("project:set-sort", sortMode),
  ensureMetadata: (assetId: string) => invoke("source:metadata", assetId),
  ensurePreview: (assetId: string, variant: PreviewVariant) => invoke("preview:ensure", assetId, variant),
  ensureClipPreview: (assetId: string, inMs: number, outMs: number) =>
    invoke("preview:ensure-clip", assetId, inMs, outMs),
  ensureIntroThumbnail: (assetId: string, inMs: number, outMs: number) =>
    invoke("preview:ensure-intro-thumbnail", assetId, inMs, outMs),
  cancelPreview: (assetId: string, variant: PreviewVariant) => invoke("preview:cancel", assetId, variant),
  cancelClipPreview: (assetId: string, inMs: number, outMs: number) =>
    invoke("preview:cancel-clip", assetId, inMs, outMs),
  chooseConcatOutput: (suggestedName: string) => invoke("concat:choose-output", suggestedName),
  prepareConcatOutput: (suggestedName: string) => invoke("concat:prepare-output", suggestedName),
  estimateConcatRender: (request: ConcatRenderEstimateRequest) => invoke("concat:estimate", request),
  chooseRenderTemporaryFolder: () => invoke("render-temp:choose"),
  validateRenderTemporaryFolder: (targetPath: string) => invoke("render-temp:validate", targetPath),
  revealRenderTemporaryFolder: () => invoke("render-temp:reveal"),
  revealRegisteredRenderTempPath: (targetPath: string) => invoke("render-temp:reveal-registered", targetPath),
  listRenderTempLocations: () => invoke("render-temp:list"),
  chooseRenderTempLocation: () => invoke("render-temp:choose-location"),
  setRenderTempLocations: (locations) => invoke("render-temp:set-locations", locations),
  getRenderHardwareCapabilities: (force = false) => invoke("render-hardware:get", force),
  runRenderPerformanceBenchmark: () => invoke("render-benchmark:run"),
  startConcatRender: (request: ConcatRenderRequest) => invoke("concat:start", request),
  createAudioPreview: (request: AudioPreviewRequest) => invoke("audio-preview:create", request),
  cancelAudioPreview: () => invoke("audio-preview:cancel"),
  getConcatRenderResumeOffer: () => invoke("concat:resume-offer"),
  analyzeConcatRenderResume: (checkpointId: string) => invoke("concat:analyze-resume", checkpointId),
  analyzeConcatRenderStorage: (checkpointId: string) => invoke("concat:analyze-resume-storage", checkpointId),
  executeConcatRenderStoragePlan: (request: ExecuteResumeStoragePlanRequest) =>
    invoke("concat:execute-resume-storage-plan", request),
  scanAndRemapConcatRenderArtifacts: (checkpointId: string) => invoke("concat:scan-remap-artifacts", checkpointId),
  analyzeTemporaryArtifacts: () => invoke("render-temp:analyze-artifacts"),
  executeTemporaryArtifactActions: (request: ExecuteTemporaryArtifactActionsRequest) =>
    invoke("render-temp:execute-artifact-actions", request),
  resumeConcatRender: (checkpointId: string) => invoke("concat:resume", checkpointId),
  discardConcatRenderResume: (checkpointId: string) => invoke("concat:discard-resume", checkpointId),
  remapConcatRenderResume: (request: import("../shared/domain").RenderCheckpointRemapRequest) =>
    invoke("concat:remap-resume", request),
  discardConcatVideoMaster: () => invoke("concat:discard-video-master"),
  cancelConcatRender: () => invoke("concat:cancel"),
  revealConcatOutput: (jobId: string) => invoke("concat:reveal", jobId),
  playConcatOutput: (jobId: string) => invoke("concat:play", jobId),
  copyPreviewOutputPath: (jobId: string) => invoke("output-history:copy-path", jobId),
  getPreviewOutputHistory: () => invoke("output-history:get"),
  chooseExistingPreviewOutputs: () => invoke("output-history:choose-existing"),
  removePreviewOutputRecord: (jobId: string) => invoke("output-history:remove-record", jobId),
  confirmPreviewOutputIdentity: (jobId: string) => invoke("output-history:confirm-identity", jobId),
  analyzeIntro: (assetIds: string[], maxDurationMs: number, maxSegmentDurationMs: number) =>
    invoke("intro:analyze", assetIds, maxDurationMs, maxSegmentDurationMs),
  cancelIntroAnalysis: () => invoke("intro:cancel-analysis"),
  getAiSettings: () => invoke("ai:get-settings"),
  saveAiAccount: (input: AiAccountSaveInput) => invoke("ai:save-account", input),
  saveGeminiReviewSettings: (input: GeminiReviewSettingsUpdate) => invoke("ai:save-gemini-review", input),
  setActiveAiAccount: (accountId: string) => invoke("ai:set-active-account", accountId),
  removeAiAccount: (accountId: string) => invoke("ai:remove-account", accountId),
  testAiAccount: (accountId: string) => invoke("ai:test-account", accountId),
  getTranslationSettings: () => invoke("translation:get-settings"),
  updateTranslationSettings: (update: TranslationSettingsUpdate) => invoke("translation:update-settings", update),
  testGoogleTranslation: () => invoke("translation:test-google"),
  transcribeVoiceInput: (request: VoiceInputRequest) => invoke("ai:transcribe-voice-input", request),
  setAiStoryContext: (context: AiStoryContext) => invoke("project:set-ai-story-context", context),
  getAiPublishAssets: () => invoke("publish:get-assets"),
  setAiPublishAssets: (assets) => invoke("publish:set-assets", assets),
  generateAiPublishAssets: (options: AiPublishGenerationOptions) => invoke("publish:generate", options),
  cancelAiPublishAssets: () => invoke("publish:cancel"),
  choosePublishThumbnailOutput: (format: "jpg" | "png") => invoke("publish:thumbnail:choose-output", format),
  choosePublishThumbnailImport: () => invoke("publish:thumbnail:choose-import"),
  authorizeYoutubeThumbnailCandidate: (candidateId: string) =>
    invoke("youtube:thumbnail:authorize-candidate", candidateId),
  renderPublishThumbnail: (request: ThumbnailRenderRequest) => invoke("publish:thumbnail:render", request),
  onPublishProgress: (callback: (progress: PublishProgress) => void) => subscribe("publish:progress", callback),
  clearPublishProgressListeners: () => ipcRenderer.removeAllListeners("publish:progress"),
  generateAiSubtitles: (options: AiSubtitleGenerationOptions) => invoke("subtitle:ai-generate", options),
  getSubtitleAnalysisVideo: () => invoke("subtitle:analysis-video:get"),
  getSubtitleVisualPreflight: (options: SubtitleVisualAnalysisOptions) => invoke("subtitle:visual-preflight", options),
  refreshAiModels: (provider: "OPENAI" | "GEMINI", accountId?: string) =>
    invoke("ai:models:refresh", provider, accountId),
  testAiVision: (provider: "OPENAI" | "GEMINI", accountId?: string, modelId?: string) =>
    invoke("ai:vision:test", provider, accountId, modelId),
  getStandaloneSubtitleWorkspace: () => invoke("subtitle:workspace:get"),
  importStandaloneSubtitleWorkspaceFromSrt: () => invoke("subtitle:workspace:import-srt"),
  saveStandaloneSubtitleWorkspace: (id: string, cues: SubtitleCue[]) => invoke("subtitle:workspace:save", id, cues),
  exportStandaloneSubtitleWorkspace: (id: string, token: string) => invoke("subtitle:workspace:export", id, token),
  getSubtitleEvidenceFrame: (id: string, time: number) => invoke("subtitle:workspace:frame", id, time),
  getSubtitleAiCheckJob: () => invoke("subtitle:ai-check:get"),
  prepareProjectSubtitleAiCheck: () => invoke("subtitle:project-ai-check:prepare"),
  startSubtitleAiCheck: (request: SubtitleAiCheckRequest) => invoke("subtitle:ai-check:start", request),
  pauseSubtitleAiCheck: () => invoke("subtitle:ai-check:pause"),
  resumeSubtitleAiCheck: () => invoke("subtitle:ai-check:resume"),
  stopSubtitleAiCheck: () => invoke("subtitle:ai-check:stop"),
  applySubtitleAiCheckAction: (action: SubtitleAiCheckAction) => invoke("subtitle:ai-check:action", action),
  onSubtitleAiCheckProgress: (callback: (progress: SubtitleAiCheckProgress) => void) =>
    subscribe("subtitle:ai-check:progress", callback),
  clearSubtitleAiCheckProgressListeners: () => ipcRenderer.removeAllListeners("subtitle:ai-check:progress"),
  chooseSubtitleAnalysisVideo: () => invoke("subtitle:analysis-video:choose"),
  analyzeMaterialForSubtitles: (request: MaterialSubtitleAnalysisRequest) =>
    invoke("subtitle:material-analyze", request),
  cancelMaterialSubtitleAnalysis: () => invoke("subtitle:material-cancel"),
  startSubtitleVisualAnalysis: (options: SubtitleVisualAnalysisOptions) => invoke("subtitle:visual-job:start", options),
  pauseSubtitleVisualAnalysis: () => invoke("subtitle:visual-job:pause"),
  resumeSubtitleVisualAnalysis: () => invoke("subtitle:visual-job:resume"),
  cancelSubtitleVisualAnalysis: () => invoke("subtitle:visual-job:cancel"),
  regenerateSubtitleVisualCue: (request: SubtitleVisualCueRegenerateRequest) =>
    invoke("subtitle:visual-cue:regenerate", request),
  onSubtitleVisualAnalysisProgress: (callback: (progress: SubtitleVisualAnalysisProgress) => void) =>
    subscribe("subtitle:visual-job:progress", callback),
  clearSubtitleVisualAnalysisProgressListeners: () => ipcRenderer.removeAllListeners("subtitle:visual-job:progress"),
  buildSubtitleIntroPreview: (includeBgm = false) => invoke("subtitle:build-intro-preview", includeBgm),
  cancelSubtitleIntroPreview: () => invoke("subtitle:cancel-intro-preview"),
  cancelAiSubtitles: () => invoke("subtitle:ai-cancel"),
  getExternalPlayerSettings: () => invoke("external-player:get-settings"),
  updateExternalPlayerSettings: (update: ExternalPlayerSettingsUpdate) =>
    invoke("external-player:update-settings", update),
  chooseCustomPlayer: () => invoke("external-player:choose-custom"),
  removeCustomPlayer: (playerId: ExternalPlayerId) => invoke("external-player:remove-custom", playerId),
  openExternalMedia: (assetId: string, target: ExternalMediaTarget) => invoke("external-player:open", assetId, target),
  chooseBgmFiles: () => invoke("bgm:choose-files"),
  addBgmYoutubeReferences: (urls: string[]) => invoke("bgm:add-youtube-references", urls),
  resolveBgmReference: (trackId: string, rightsConfirmed: boolean) =>
    invoke("bgm:resolve-reference", trackId, rightsConfirmed),
  sequenceBgmTracks: () => invoke("bgm:sequence"),
  setSourceAudioVolume: (volumePercent: number) => invoke("project:set-source-audio-volume", volumePercent),
  updateBgmTrack: (track: BgmTrack) => invoke("bgm:update", track),
  removeBgmTrack: (trackId: string) => invoke("bgm:remove", trackId),
  moveBgmTrack: (trackId: string, toIndex: number) => invoke("bgm:move", trackId, toIndex),
  playBgmTrack: (trackId: string) => invoke("bgm:play", trackId),
  revealBgmTrack: (trackId: string) => invoke("bgm:reveal", trackId),
  copyBgmTrackPath: (trackId: string) => invoke("bgm:copy-path", trackId),
  openYoutubeAudioLibrary: () => invoke("bgm:open-youtube-audio-library"),
  generateMusicSuggestions: (request: MusicSuggestionRequest) => invoke("bgm:ai-suggest", request),
  cancelMusicSuggestions: () => invoke("bgm:ai-suggest-cancel"),
  openMusicSuggestion: (url: string) => invoke("bgm:open-suggestion", url),
  setSubtitleCues: (cues: SubtitleCue[], expectedToken?: string) => invoke("subtitle:set-cues", cues, expectedToken),
  chooseSubtitleInput: () => invoke("subtitle:choose-input"),
  chooseSubtitleOutput: (suggestedName: string) => invoke("subtitle:choose-output", suggestedName),
  saveSubtitleAiDraft: (outputToken: string, scopes?: SubtitleTimelineScope[]) =>
    invoke("subtitle:save-ai-draft", outputToken, scopes),
  promoteSubtitleAiDraft: (outputToken: string, choice: "BACKUP" | "OVERWRITE" | "CANCEL") =>
    invoke("subtitle:promote-ai-draft", outputToken, choice),
  exportSubtitles: (outputToken: string, scopes?: SubtitleTimelineScope[]) =>
    invoke("subtitle:export", outputToken, scopes),
  cancelSubtitleExport: () => invoke("subtitle:cancel-export"),
  getYoutubeSettings: () => invoke("youtube:get-settings"),
  updateYoutubeSettings: (update: YoutubeSettingsUpdate) => invoke("youtube:update-settings", update),
  chooseYoutubeOAuthClient: () => invoke("youtube:choose-oauth-client"),
  connectYoutube: () => invoke("youtube:connect"),
  cancelYoutubeConnect: () => invoke("youtube:cancel-connect"),
  disconnectYoutube: () => invoke("youtube:disconnect"),
  uploadYoutubeVideo: (request: YoutubeUploadRequest) => invoke("youtube:upload", request),
  retryYoutubeThumbnail: (videoId: string, thumbnailToken: string) =>
    invoke("youtube:retry-thumbnail", videoId, thumbnailToken),
  cancelYoutubeUpload: () => invoke("youtube:cancel-upload"),
  openYoutubeVideo: (videoId: string) => invoke("youtube:open-video", videoId),
  prepareYoutubeChromeHandoff: (jobId: string) => invoke("youtube:prepare-chrome-handoff", jobId),
  openPlatformUpload: (jobId: string, platform: BrowserUploadPlatform) =>
    invoke("platform-upload:open", jobId, platform),
  openPlatformPortal: (platform: BrowserUploadPlatform) => invoke("platform-upload:open-portal", platform),
  onImportProgress: (callback: (progress: ImportProgress) => void) => subscribe("import:progress", callback),
  clearImportProgressListeners: () => ipcRenderer.removeAllListeners("import:progress"),
  onConcatProgress: (callback: (progress: ConcatRenderProgress) => void) => subscribe("concat:progress", callback),
  onIntroAnalysisProgress: (callback: (progress: IntroAnalysisProgress) => void) =>
    subscribe("intro:analysis-progress", callback),
  clearIntroAnalysisProgressListeners: () => ipcRenderer.removeAllListeners("intro:analysis-progress"),
  onAiAnalysisProgress: (callback: (progress: AiAnalysisProgress) => void) =>
    subscribe("ai:analysis-progress", callback),
  clearAiAnalysisProgressListeners: () => ipcRenderer.removeAllListeners("ai:analysis-progress"),
  onSubtitlePreviewProgress: (callback: (progress: ConcatRenderProgress) => void) =>
    subscribe("subtitle:preview-progress", callback),
  onYoutubeUploadProgress: (callback: (progress: YoutubeUploadProgress) => void) =>
    subscribe("youtube:upload-progress", callback),
  clearYoutubeUploadProgressListeners: () => ipcRenderer.removeAllListeners("youtube:upload-progress"),
};

contextBridge.exposeInMainWorld("sourceApp", api);
