import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_SCOPE, DEFAULT_STYLE, cueScope, overlappingCueIds, reviewCueList, scopeNeedsReview } from "./helpers";
import type {
  AiAnalysisProgress,
  ConcatRenderProgress,
  MaterialAnalysisProvider,
  PreviewResult,
  StandaloneSubtitleWorkspace,
  SubtitleAnalysisVideoSelection,
  SubtitleCue,
  SubtitleGenerationScope,
  SubtitlePreviewResult,
  SubtitlePreviewStyle,
  SubtitleTimelineScope,
  SubtitleVisualAnalysisProgress,
  SubtitleVisualDensity,
  SubtitleVisualPreflight,
} from "../../../shared/domain";
import type { StandaloneSubtitleDraftHandle } from "../StandaloneSubtitleReview";
import { projectSubtitleSnapshotToken } from "../../../shared/subtitle-snapshot-token";
import { buildTimelinePlan } from "../../../shared/timeline-plan";
import { activeSubtitleCueAt, buildSubtitlePlaybackSegments, playbackSegmentAt } from "../../subtitle-playback";
import type { SubtitleStudioProps } from "./types";

/** Core state, refs and derived values of the subtitle review studio. */
export function useStudioState(ctx: Pick<SubtitleStudioProps, "onUnsavedChange" | "project" | "timelineDurationMs">) {
  const { onUnsavedChange, project, timelineDurationMs } = ctx;
  const [cues, setCues] = useState<SubtitleCue[]>(() => reviewCueList(project));

  const [scope, setScope] = useState<SubtitleGenerationScope>(DEFAULT_SCOPE);

  const [subtitleStyle, setSubtitleStyle] = useState<SubtitlePreviewStyle>(DEFAULT_STYLE);

  const [selectedId, setSelectedId] = useState<string | undefined>(() => project.subtitleCues[0]?.id);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(project.subtitleCues[0] ? [project.subtitleCues[0].id] : []),
  );

  const selectionAnchorId = useRef<string | undefined>(project.subtitleCues[0]?.id);

  const [cursor, setCursor] = useState(0);

  const [preview, setPreview] = useState<PreviewResult>();

  const [introPreview, setIntroPreview] = useState<SubtitlePreviewResult>();

  const [useIntroTimelinePreview, setUseIntroTimelinePreview] = useState(false);

  const [sourcePlaybackScope, setSourcePlaybackScope] = useState<SubtitleTimelineScope>("MAIN");

  const [previewError, setPreviewError] = useState<string>();

  const [progress, setProgress] = useState<AiAnalysisProgress>();

  const [previewProgress, setPreviewProgress] = useState<ConcatRenderProgress>();

  const [busy, setBusy] = useState(false);

  const [generating, setGenerating] = useState(false);

  const [buildingPreview, setBuildingPreview] = useState(false);

  const [includeSpeechTranscription, setIncludeSpeechTranscription] = useState(false);

  const [targetCueCount, setTargetCueCount] = useState(100);

  const [aiRegenerationMode, setAiRegenerationMode] = useState<
    "FILL_BLANKS" | "REPLACE_AI_SCOPE" | "PRESERVE_USER_EDITED"
  >("FILL_BLANKS");

  const [previewPlaying, setPreviewPlaying] = useState(false);

  const [playbackRate, setPlaybackRate] = useState(1);

  const [followResumeRevision, setFollowResumeRevision] = useState(0);

  const [projectAiCheckEnabled, setProjectAiCheckEnabled] = useState(false);

  const [exporting, setExporting] = useState(false);

  const [error, setError] = useState<string>();

  const [notice, setNotice] = useState<string>();

  const [analysisVideo, setAnalysisVideo] = useState<SubtitleAnalysisVideoSelection>();

  const [visualPreflight, setVisualPreflight] = useState<SubtitleVisualPreflight>();

  const [standaloneWorkspace, setStandaloneWorkspace] = useState<StandaloneSubtitleWorkspace>();

  const [visualProvider, setVisualProvider] = useState<MaterialAnalysisProvider>("CHATGPT");

  const [visualIntervalSeconds, setVisualIntervalSeconds] = useState(2);

  const [visualDensity, setVisualDensity] = useState<SubtitleVisualDensity>("STANDARD");

  const [visualSrtPolicy, setVisualSrtPolicy] = useState<"BACKUP" | "SAVE_AS" | "OVERWRITE" | "CANCEL">("BACKUP");

  const [detectSceneChanges, setDetectSceneChanges] = useState(true);

  const [deduplicateFrames, setDeduplicateFrames] = useState(true);

  const [visualTitle, setVisualTitle] = useState(project.aiStoryContext.topic ?? "");

  const [visualDescription, setVisualDescription] = useState(project.aiStoryContext.storySummary ?? "");

  const [visualProgress, setVisualProgress] = useState<SubtitleVisualAnalysisProgress>({
    status: "IDLE",
    rawFrames: 0,
    sceneFrames: 0,
    deduplicatedFrames: 0,
    sentFrames: 0,
    requests: 0,
    elapsedMs: 0,
    tokens: 0,
    cacheHits: 0,
    temporaryBytes: 0,
  });

  const [savedDraftToken, setSavedDraftToken] = useState<{ token: string; officialExists: boolean }>();

  const [localDirty, setLocalDirty] = useState(false);

  const [closePrompt, setClosePrompt] = useState<"close" | "settings">();

  const [standaloneDraft, setStandaloneDraft] = useState({ dirty: false, busy: false });

  const standaloneDraftRef = useRef<StandaloneSubtitleDraftHandle>(null);

  useEffect(() => {
    onUnsavedChange?.(localDirty || standaloneDraft.dirty || standaloneDraft.busy);
  }, [localDirty, standaloneDraft, onUnsavedChange]);

  const [forceReviewPrompt, setForceReviewPrompt] = useState(false);

  const [lineWidthCueId, setLineWidthCueId] = useState<string>();

  const [lineWidthDraft, setLineWidthDraft] = useState("");

  const [positionCueId, setPositionCueId] = useState<string>();

  const [reviewQueueIds, setReviewQueueIds] = useState<string[]>([]);

  const [visualDraftLanguage, setVisualDraftLanguage] = useState("zh-TW");

  const [localCorrectionText, setLocalCorrectionText] = useState("");

  const [previewHistoryRevision, setPreviewHistoryRevision] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);

  const selectedTextEditorRef = useRef<HTMLTextAreaElement>(null);

  const positionNudgeRef = useRef<HTMLDivElement>(null);

  const cueListRef = useRef<HTMLElement>(null);

  const cueRowRefs = useRef(new Map<string, HTMLDivElement>());

  const manualFollowUntilRef = useRef(0);

  const manualFollowTimerRef = useRef<number | undefined>(undefined);

  const programmaticFollowUntilRef = useRef(0);

  const continuePlaybackRef = useRef(false);

  const handoffSegmentIdRef = useRef<string | undefined>(undefined);

  const imagePlaybackAnchorRef = useRef<{ segmentId: string; projectMs: number; wallMs: number } | undefined>(
    undefined,
  );

  // Compare the actual subtitle snapshot, not unrelated background project saves.
  // A local edit must not silently replace newer externally generated subtitles.
  const subtitleSignature = useMemo(() => projectSubtitleSnapshotToken(project), [project]);

  const latestSubtitleSignatureRef = useRef(subtitleSignature);

  latestSubtitleSignatureRef.current = subtitleSignature;

  const draftBaseSignatureRef = useRef(subtitleSignature);

  const savedSubtitleSignatureRef = useRef<string | undefined>(undefined);

  // The newly rendered project is already our committed result even before
  // passive effects run. Immediate consecutive controls must not see a false conflict.
  if (savedSubtitleSignatureRef.current === subtitleSignature) draftBaseSignatureRef.current = subtitleSignature;

  const selectedScopes = useMemo(
    () => [...(scope.intro ? ["INTRO" as const] : []), ...(scope.main ? ["MAIN" as const] : [])],
    [scope],
  );

  const introDurationMs = useMemo(
    () => buildTimelinePlan({ ...project, timelineOrder: [] }, { includeIntro: true }).durationMs,
    [project],
  );

  const introOpenAiCount = useMemo(
    () => project.introSegments.filter((clip) => clip.analysisMode === "OPENAI_STORY_MATCH").length,
    [project.introSegments],
  );

  const visibleCues = useMemo(
    () => cues.filter((cue) => selectedScopes.includes(cueScope(cue))),
    [cues, selectedScopes],
  );

  const overlappingIds = useMemo(() => overlappingCueIds(visibleCues), [visibleCues]);

  useEffect(() => {
    console.info("[SUBTITLE_UI]", {
      projectId: project.id,
      loaded: project.subtitleCues.length,
      renderedRows: visibleCues.length,
      drafts: cues.filter((cue) => cue.reviewStatus === "DRAFT").length,
    });
  }, [project.id, project.subtitleCues.length, visibleCues.length]);

  const selected = cues.find((cue) => cue.id === selectedId && selectedScopes.includes(cueScope(cue)));

  const selectedTimelineDurationMs =
    selected && cueScope(selected) === "INTRO"
      ? introDurationMs
      : scope.intro && !scope.main
        ? introDurationMs
        : timelineDurationMs;

  const needsReview = cues.length > 0 && cues.some((cue) => scopeNeedsReview(project, cueScope(cue)));

  const counts = useMemo(
    () => ({
      draft: visibleCues.filter((cue) => cue.reviewStatus === "DRAFT").length,
      confirmed: visibleCues.filter((cue) => (cue.reviewStatus ?? "CONFIRMED") === "CONFIRMED").length,
      rejected: visibleCues.filter((cue) => cue.reviewStatus === "REJECTED").length,
    }),
    [visibleCues],
  );

  const reviewableVisibleCues = useMemo(
    () => visibleCues.filter((cue) => cue.reviewStatus !== "REJECTED"),
    [visibleCues],
  );

  const allVisibleConfirmed =
    reviewableVisibleCues.length > 0 &&
    reviewableVisibleCues.every((cue) => (cue.reviewStatus ?? "CONFIRMED") === "CONFIRMED");

  const playbackScope: SubtitleTimelineScope = useIntroTimelinePreview ? "INTRO" : sourcePlaybackScope;

  const playbackSegments = useMemo(
    () => buildSubtitlePlaybackSegments(project, playbackScope),
    [project, playbackScope],
  );

  const sourceSelection = useMemo(() => {
    if (useIntroTimelinePreview) return undefined;
    const segment = playbackSegmentAt(playbackSegments, cursor) ?? playbackSegments[0];
    return segment
      ? {
          asset: segment.asset,
          sourceStartMs: segment.sourceStartMs,
          sourceEndMs: segment.sourceEndMs,
          projectStartMs: segment.projectStartMs,
          projectEndMs: segment.projectEndMs,
          ownershipEndMs: segment.ownershipEndMs,
          segmentId: segment.id,
        }
      : undefined;
  }, [cursor, playbackSegments, useIntroTimelinePreview]);

  const activeSourcePreview = useMemo(() => {
    if (!preview || !sourceSelection || preview.assetId !== sourceSelection.asset.id) return undefined;
    if (sourceSelection.asset.kind === "IMAGE") return preview.variant === "IMAGE_PREVIEW" ? preview : undefined;
    return preview.variant === "VIDEO_CLIP_PROXY" || preview.variant === "VIDEO_PROXY" ? preview : undefined;
  }, [preview, sourceSelection?.asset.id, sourceSelection?.asset.kind]);

  const activeOverlayCue = useMemo(() => {
    return activeSubtitleCueAt(cues, playbackScope, cursor);
  }, [cues, cursor, playbackScope]);

  const navigationCueId = selected && cueScope(selected) === playbackScope ? selectedId : activeOverlayCue?.id;

  return {
    cues,
    setCues,
    scope,
    setScope,
    subtitleStyle,
    setSubtitleStyle,
    selectedId,
    setSelectedId,
    selectedIds,
    setSelectedIds,
    selectionAnchorId,
    cursor,
    setCursor,
    preview,
    setPreview,
    introPreview,
    setIntroPreview,
    useIntroTimelinePreview,
    setUseIntroTimelinePreview,
    sourcePlaybackScope,
    setSourcePlaybackScope,
    previewError,
    setPreviewError,
    progress,
    setProgress,
    previewProgress,
    setPreviewProgress,
    busy,
    setBusy,
    generating,
    setGenerating,
    buildingPreview,
    setBuildingPreview,
    includeSpeechTranscription,
    setIncludeSpeechTranscription,
    targetCueCount,
    setTargetCueCount,
    aiRegenerationMode,
    setAiRegenerationMode,
    previewPlaying,
    setPreviewPlaying,
    playbackRate,
    setPlaybackRate,
    followResumeRevision,
    setFollowResumeRevision,
    projectAiCheckEnabled,
    setProjectAiCheckEnabled,
    exporting,
    setExporting,
    error,
    setError,
    notice,
    setNotice,
    analysisVideo,
    setAnalysisVideo,
    visualPreflight,
    setVisualPreflight,
    standaloneWorkspace,
    setStandaloneWorkspace,
    visualProvider,
    setVisualProvider,
    visualIntervalSeconds,
    setVisualIntervalSeconds,
    visualDensity,
    setVisualDensity,
    visualSrtPolicy,
    setVisualSrtPolicy,
    detectSceneChanges,
    setDetectSceneChanges,
    deduplicateFrames,
    setDeduplicateFrames,
    visualTitle,
    setVisualTitle,
    visualDescription,
    setVisualDescription,
    visualProgress,
    setVisualProgress,
    savedDraftToken,
    setSavedDraftToken,
    localDirty,
    setLocalDirty,
    closePrompt,
    setClosePrompt,
    standaloneDraft,
    setStandaloneDraft,
    standaloneDraftRef,
    forceReviewPrompt,
    setForceReviewPrompt,
    lineWidthCueId,
    setLineWidthCueId,
    lineWidthDraft,
    setLineWidthDraft,
    positionCueId,
    setPositionCueId,
    reviewQueueIds,
    setReviewQueueIds,
    visualDraftLanguage,
    setVisualDraftLanguage,
    localCorrectionText,
    setLocalCorrectionText,
    previewHistoryRevision,
    setPreviewHistoryRevision,
    videoRef,
    selectedTextEditorRef,
    positionNudgeRef,
    cueListRef,
    cueRowRefs,
    manualFollowUntilRef,
    manualFollowTimerRef,
    programmaticFollowUntilRef,
    continuePlaybackRef,
    handoffSegmentIdRef,
    imagePlaybackAnchorRef,
    subtitleSignature,
    latestSubtitleSignatureRef,
    draftBaseSignatureRef,
    savedSubtitleSignatureRef,
    selectedScopes,
    introDurationMs,
    introOpenAiCount,
    visibleCues,
    overlappingIds,
    selected,
    selectedTimelineDurationMs,
    needsReview,
    counts,
    reviewableVisibleCues,
    allVisibleConfirmed,
    playbackScope,
    playbackSegments,
    sourceSelection,
    activeSourcePreview,
    activeOverlayCue,
    navigationCueId,
  };
}
