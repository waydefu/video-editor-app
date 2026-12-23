import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ConcatRenderProgress,
  IntroAnalysisProgress,
  IntroAnalysisResult,
  IntroSuggestion,
  SubtitlePreviewResult,
} from "../../../shared/domain";
import { formatMinuteSecondInput, parseMinuteSecondInput } from "../../format";
import {
  DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS,
  DEFAULT_INTRO_TARGET_DURATION_MS,
  INTRO_DURATION_WARNING_MS,
  INTRO_EDIT_MIN_SEGMENT_MS,
  INTRO_MAX_SEGMENTS,
  INTRO_MIN_SEGMENT_MS,
} from "../../../shared/domain";
import type { IntroPreviewMedia, IntroThumbnailState, ManualAddResult } from "./types";
import { useProjectOperationLifetime } from "../../project-operation-lifetime";
import { introThumbnailSignature } from "./helpers";
import { buildInsertionAudioPlan } from "../../../shared/insertion-audio-plan";
import { introSegmentsForOutput } from "../../../shared/intro-duration";
import { colorPreset } from "../../../shared/color-presets";
import type { IntroStudioProps } from "./types";

/** Core state, refs, thumbnail observer and derived values of the intro studio. */
export function useIntroState(ctx: Pick<IntroStudioProps, "project">) {
  const { project } = ctx;
  const [assets, setAssets] = useState(project.sources);

  const [analysis, setAnalysis] = useState<IntroAnalysisResult | undefined>(() =>
    project.introAnalysisResult ? structuredClone(project.introAnalysisResult) : undefined,
  );

  const [analysisAppliedAt, setAnalysisAppliedAt] = useState<string>();

  const [progress, setProgress] = useState<IntroAnalysisProgress>();

  const [suggestions, setSuggestions] = useState<IntroSuggestion[]>(() => structuredClone(project.introSegments));

  const [selectedId, setSelectedId] = useState<string | undefined>(() => project.introSegments[0]?.id);

  const [manualAssetId, setManualAssetId] = useState(project.sources[0]?.id ?? "");

  const [targetDurationText, setTargetDurationText] = useState(() =>
    formatMinuteSecondInput(project.introTargetDurationMs ?? DEFAULT_INTRO_TARGET_DURATION_MS),
  );

  const [segmentMaxSecondsText, setSegmentMaxSecondsText] = useState(() =>
    String((project.introSegmentMaxDurationMs ?? DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS) / 1000),
  );

  const [introPrompt, setIntroPrompt] = useState(project.aiStoryContext.introPrompt ?? "");

  const [baseAssetId, setBaseAssetId] = useState(project.aiStoryContext.introBaseAssetId ?? "");

  const [preview, setPreview] = useState<IntroPreviewMedia>();

  const [previewError, setPreviewError] = useState<string>();

  const [previewRetry, setPreviewRetry] = useState(0);

  const [proxyFallbackSegmentId, setProxyFallbackSegmentId] = useState<string>();

  const [analyzing, setAnalyzing] = useState(false);

  const [cancelling, setCancelling] = useState(false);

  const [importing, setImporting] = useState(false);

  const [busy, setBusy] = useState(false);

  const busyRef = useRef(false);

  const captureOperation = useProjectOperationLifetime(project.id);

  const [error, setError] = useState<string>();

  const [notice, setNotice] = useState<string>();

  const [manualAddResult, setManualAddResult] = useState<ManualAddResult>();

  const [showOutput, setShowOutput] = useState(false);

  const [showShorts, setShowShorts] = useState(false);

  const [previewPlaying, setPreviewPlaying] = useState(false);

  const [previewCurrentMs, setPreviewCurrentMs] = useState(0);

  const [loopMode, setLoopMode] = useState<"ALL" | "SINGLE">("ALL");

  const [imageLoopCycle, setImageLoopCycle] = useState(0);

  const [includeBgmPreview, setIncludeBgmPreview] = useState(false);

  const [bgmPreview, setBgmPreview] = useState<SubtitlePreviewResult>();

  const [bgmPreviewProgress, setBgmPreviewProgress] = useState<ConcatRenderProgress>();

  const [buildingBgmPreview, setBuildingBgmPreview] = useState(false);

  const [previewHistoryRevision, setPreviewHistoryRevision] = useState(0);

  const [draggingSuggestionId, setDraggingSuggestionId] = useState<string>();

  const [dragTargetSuggestionId, setDragTargetSuggestionId] = useState<string>();

  const [introThumbnails, setIntroThumbnails] = useState<Record<string, IntroThumbnailState>>({});

  const [thumbnailErrors, setThumbnailErrors] = useState<Record<string, true>>({});

  const [thumbnailReloadRevision, setThumbnailReloadRevision] = useState(0);

  const [expandedSegmentId, setExpandedSegmentId] = useState<string>();

  const [moreMenuSegmentId, setMoreMenuSegmentId] = useState<string>();

  const thumbnailNodesRef = useRef(new Map<string, HTMLElement>());

  const thumbnailObserverRef = useRef<IntersectionObserver | undefined>(undefined);

  const thumbnailRequestsRef = useRef(new Set<string>());

  /** Segment id -> the clip and source state whose thumbnail failed; not requested again until either changes. */
  const failedThumbnailsRef = useRef(new Map<string, Set<string>>());

  const videoRef = useRef<HTMLVideoElement>(null);

  const insertionSfxRef = useRef<HTMLAudioElement>(null);

  const insertionBgmRef = useRef<HTMLAudioElement>(null);

  const previousInsertionBgmRef = useRef<string | undefined>(undefined);

  const bgmPreviewRef = useRef<HTMLVideoElement>(null);

  const advancingRef = useRef(false);

  const projectRef = useRef(project);

  const introDragOrderRef = useRef<IntroSuggestion[] | undefined>(undefined);

  const introDraggedIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const api = window.sourceApp as typeof window.sourceApp & {
      ensureIntroThumbnail?: (assetId: string, inMs: number, outMs: number) => Promise<{ url: string }>;
    };
    const ensureIntroThumbnail = api.ensureIntroThumbnail;
    if (!ensureIntroThumbnail) return;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const segmentId = (entry.target as HTMLElement).dataset.segmentId;
          const item = suggestions.find((candidate) => candidate.id === segmentId);
          if (!item) return;
          const signature = introThumbnailSignature(item);
          if (introThumbnails[item.id]?.signature === signature || thumbnailRequestsRef.current.has(signature)) return;
          const sourceKey = assets.find((asset) => asset.id === item.assetId)?.previewCacheKey;
          const attemptKey = `${signature}:${sourceKey ?? ""}`;
          if (failedThumbnailsRef.current.get(item.id)?.has(attemptKey)) return;
          observer.unobserve(entry.target);
          thumbnailRequestsRef.current.add(signature);
          setThumbnailErrors((current) => {
            if (!current[item.id]) return current;
            const next = { ...current };
            delete next[item.id];
            return next;
          });
          void ensureIntroThumbnail(item.assetId, item.inMs, item.outMs)
            .then((result) => {
              setIntroThumbnails((current) => ({ ...current, [item.id]: { signature, url: result.url } }));
            })
            .catch(() => {
              // Failures may arrive out of order after quick edits, so one remembered range is not enough.
              const failed = failedThumbnailsRef.current.get(item.id) ?? new Set<string>();
              failedThumbnailsRef.current.set(item.id, failed.add(attemptKey));
              setThumbnailErrors((current) => ({ ...current, [item.id]: true }));
            })
            .finally(() => {
              thumbnailRequestsRef.current.delete(signature);
            });
        });
      },
      { rootMargin: "160px 0px" },
    );
    thumbnailObserverRef.current = observer;
    thumbnailNodesRef.current.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [suggestions, assets, introThumbnails, thumbnailReloadRevision]);

  const registerThumbnailNode = (segmentId: string, node: HTMLElement | null) => {
    const previous = thumbnailNodesRef.current.get(segmentId);
    if (previous && previous !== node) thumbnailObserverRef.current?.unobserve(previous);
    if (node) {
      node.dataset.segmentId = segmentId;
      thumbnailNodesRef.current.set(segmentId, node);
      thumbnailObserverRef.current?.observe(node);
    } else thumbnailNodesRef.current.delete(segmentId);
  };

  const selected = suggestions.find((item) => item.id === selectedId);

  const assetById = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);

  const selectedAsset = selected ? assetById.get(selected.assetId) : undefined;

  const insertionAudioPlan = useMemo(
    () => buildInsertionAudioPlan({ ...project, sources: assets, introSegments: suggestions }, { purpose: "INTRO" }),
    [project, assets, suggestions],
  );

  const insertionAudioByInstance = useMemo(
    () => new Map(insertionAudioPlan.items.map((item) => [item.instanceId, item])),
    [insertionAudioPlan],
  );

  const selectedInsertionAudio = selected
    ? insertionAudioPlan.items.find((item) => item.instanceId === selected.id)
    : undefined;

  const selectedInsertionBgm = selectedInsertionAudio?.bgmTrackId
    ? project.bgmTracks.find((track) => track.id === selectedInsertionAudio.bgmTrackId)
    : undefined;

  const selectedDisplayWidth = selectedAsset?.mediaInfo?.displayWidth ?? selectedAsset?.mediaInfo?.width ?? 16;

  const selectedDisplayHeight = selectedAsset?.mediaInfo?.displayHeight ?? selectedAsset?.mediaInfo?.height ?? 9;

  const selectedActiveZoom = selectedAsset?.zoomSegments?.find(
    (segment) => previewCurrentMs >= segment.startMs && previewCurrentMs < segment.endMs,
  );

  const totalDurationMs = suggestions.reduce((sum, item) => sum + item.outMs - item.inMs, 0);

  const parsedTargetDurationMs = parseMinuteSecondInput(targetDurationText);

  const effectiveTargetDurationMs =
    parsedTargetDurationMs ?? project.introTargetDurationMs ?? DEFAULT_INTRO_TARGET_DURATION_MS;

  const outputSegmentMaxMs = project.introSegmentMaxDurationMs ?? DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS;

  const outputSuggestions = useMemo(
    () => introSegmentsForOutput(suggestions, outputSegmentMaxMs),
    [suggestions, outputSegmentMaxMs],
  );

  const outputTotalDurationMs = outputSuggestions.reduce((sum, item) => sum + item.outMs - item.inMs, 0);

  const warningSuggestions = suggestions.filter((item) => {
    const durationMs = item.outMs - item.inMs;
    return durationMs < INTRO_MIN_SEGMENT_MS || durationMs > outputSegmentMaxMs;
  });

  const hasInvalidSegmentDuration = suggestions.some((item) => {
    const durationMs = item.outMs - item.inMs;
    return durationMs < INTRO_EDIT_MIN_SEGMENT_MS;
  });

  const introLimitExceeded =
    suggestions.length > INTRO_MAX_SEGMENTS ||
    outputTotalDurationMs > effectiveTargetDurationMs ||
    hasInvalidSegmentDuration;

  const introDurationWarning = totalDurationMs > INTRO_DURATION_WARNING_MS;

  const cloudAnalyzedCount =
    analysis?.cloudAnalyzedCount ?? suggestions.filter((item) => item.analysisMode === "OPENAI_STORY_MATCH").length;

  const analysisMode = cloudAnalyzedCount > 0 ? "OPENAI_STORY_MATCH" : "LOCAL_SIGNAL_ONLY";

  const activeColorPreset = colorPreset(project.colorSettings.introPresetId);

  const confirmedIntroSubtitleCount = project.subtitleCues.filter(
    (cue) => (cue.reviewStatus ?? "CONFIRMED") === "CONFIRMED" && (cue.timelineScope ?? "MAIN") === "INTRO",
  ).length;

  const introSubtitlesNeedReview =
    project.subtitleCues.some((cue) => (cue.timelineScope ?? "MAIN") === "INTRO") &&
    (project.introSubtitleReviewRevision ?? project.subtitleTimelineRevision) !==
      (project.introTimelineRevision ?? project.timelineRevision);

  return {
    assets,
    setAssets,
    analysis,
    setAnalysis,
    analysisAppliedAt,
    setAnalysisAppliedAt,
    progress,
    setProgress,
    suggestions,
    setSuggestions,
    selectedId,
    setSelectedId,
    manualAssetId,
    setManualAssetId,
    targetDurationText,
    setTargetDurationText,
    segmentMaxSecondsText,
    setSegmentMaxSecondsText,
    introPrompt,
    setIntroPrompt,
    baseAssetId,
    setBaseAssetId,
    preview,
    setPreview,
    previewError,
    setPreviewError,
    previewRetry,
    setPreviewRetry,
    proxyFallbackSegmentId,
    setProxyFallbackSegmentId,
    analyzing,
    setAnalyzing,
    cancelling,
    setCancelling,
    importing,
    setImporting,
    busy,
    setBusy,
    busyRef,
    captureOperation,
    error,
    setError,
    notice,
    setNotice,
    manualAddResult,
    setManualAddResult,
    showOutput,
    setShowOutput,
    showShorts,
    setShowShorts,
    previewPlaying,
    setPreviewPlaying,
    previewCurrentMs,
    setPreviewCurrentMs,
    loopMode,
    setLoopMode,
    imageLoopCycle,
    setImageLoopCycle,
    includeBgmPreview,
    setIncludeBgmPreview,
    bgmPreview,
    setBgmPreview,
    bgmPreviewProgress,
    setBgmPreviewProgress,
    buildingBgmPreview,
    setBuildingBgmPreview,
    previewHistoryRevision,
    setPreviewHistoryRevision,
    draggingSuggestionId,
    setDraggingSuggestionId,
    dragTargetSuggestionId,
    setDragTargetSuggestionId,
    introThumbnails,
    setIntroThumbnails,
    thumbnailErrors,
    setThumbnailErrors,
    thumbnailReloadRevision,
    setThumbnailReloadRevision,
    expandedSegmentId,
    setExpandedSegmentId,
    moreMenuSegmentId,
    setMoreMenuSegmentId,
    thumbnailNodesRef,
    thumbnailObserverRef,
    thumbnailRequestsRef,
    failedThumbnailsRef,
    videoRef,
    insertionSfxRef,
    insertionBgmRef,
    previousInsertionBgmRef,
    bgmPreviewRef,
    advancingRef,
    projectRef,
    introDragOrderRef,
    introDraggedIdRef,
    registerThumbnailNode,
    selected,
    assetById,
    selectedAsset,
    insertionAudioPlan,
    insertionAudioByInstance,
    selectedInsertionAudio,
    selectedInsertionBgm,
    selectedDisplayWidth,
    selectedDisplayHeight,
    selectedActiveZoom,
    totalDurationMs,
    parsedTargetDurationMs,
    effectiveTargetDurationMs,
    outputSegmentMaxMs,
    outputSuggestions,
    outputTotalDurationMs,
    warningSuggestions,
    hasInvalidSegmentDuration,
    introLimitExceeded,
    introDurationWarning,
    cloudAnalyzedCount,
    analysisMode,
    activeColorPreset,
    confirmedIntroSubtitleCount,
    introSubtitlesNeedReview,
  };
}
