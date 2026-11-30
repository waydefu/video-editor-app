import { buildOverlayStyle } from "./cue-operations";
import { cueScope } from "./helpers";
import { projectClockToSourceMs, sourceTimeToProjectClockMs } from "../../subtitle-playback";
import {
  resolveSubtitleCuePosition,
  subtitleFrameFontSize,
  subtitleFrameOutlineWidth,
  subtitleFrameShadowSize,
} from "../../../shared/subtitle-text";
import type { useStudioState } from "./useStudioState";
import type { SubtitleStudioProps } from "./types";

type FromStudioState = ReturnType<typeof useStudioState>;

/** Time-update hand-off, play/pause toggle and overlay presentation values. */
export function useStudioPlayback(
  ctx: Pick<SubtitleStudioProps, "timelineDurationMs"> &
    Pick<
      FromStudioState,
      | "activeOverlayCue"
      | "activeSourcePreview"
      | "continuePlaybackRef"
      | "cues"
      | "handoffSegmentIdRef"
      | "introDurationMs"
      | "introPreview"
      | "playbackScope"
      | "playbackSegments"
      | "selectedId"
      | "selectedScopes"
      | "setCursor"
      | "setPreviewPlaying"
      | "setSelectedId"
      | "sourceSelection"
      | "subtitleStyle"
      | "useIntroTimelinePreview"
      | "videoRef"
    >,
) {
  const {
    activeOverlayCue,
    activeSourcePreview,
    continuePlaybackRef,
    cues,
    handoffSegmentIdRef,
    introDurationMs,
    introPreview,
    playbackScope,
    playbackSegments,
    selectedId,
    selectedScopes,
    setCursor,
    setPreviewPlaying,
    setSelectedId,
    sourceSelection,
    subtitleStyle,
    timelineDurationMs,
    useIntroTimelinePreview,
    videoRef,
  } = ctx;
  const handleTimeUpdate = (forceResume = false) => {
    const player = videoRef.current;
    if (!player) return;
    if (useIntroTimelinePreview && introPreview) {
      const nextCursor = Math.min(introPreview.durationMs, player.currentTime * 1000);
      setCursor(nextCursor);
      const active = cues.find(
        (cue) =>
          cueScope(cue) === "INTRO" &&
          cue.reviewStatus !== "REJECTED" &&
          cue.startMs <= nextCursor &&
          cue.endMs > nextCursor,
      );
      if (active && active.id !== selectedId) setSelectedId(active.id);
      return;
    }
    if (!sourceSelection) return;
    const previewSourceStartMs =
      activeSourcePreview?.variant === "VIDEO_CLIP_PROXY"
        ? (activeSourcePreview.sourceStartMs ?? sourceSelection.sourceStartMs)
        : 0;
    const sourceTimeMs = previewSourceStartMs + player.currentTime * 1000;
    const segment = playbackSegments.find((item) => item.id === sourceSelection.segmentId);
    if (!segment) return;
    if (handoffSegmentIdRef.current === segment.id) return;
    const nextCursor = sourceTimeToProjectClockMs(segment, sourceTimeMs);
    setCursor(nextCursor);
    const ownershipSourceEndMs = projectClockToSourceMs(segment, segment.ownershipEndMs);
    if (sourceTimeMs >= ownershipSourceEndMs - 1) {
      const currentIndex = playbackSegments.findIndex((item) => item.id === segment.id);
      const next = playbackSegments[currentIndex + 1];
      if (next) {
        handoffSegmentIdRef.current = segment.id;
        continuePlaybackRef.current = continuePlaybackRef.current || forceResume || !player.paused;
        player.pause();
        setCursor((current) => Math.max(current, next.projectStartMs));
      } else {
        player.pause();
        setCursor(segment.ownershipEndMs);
      }
    }
  };

  const togglePlayback = () => {
    const player = videoRef.current;
    if (player) void (player.paused ? player.play() : Promise.resolve(player.pause()));
    else if (sourceSelection?.asset.kind === "IMAGE")
      setPreviewPlaying((playing) => {
        continuePlaybackRef.current = false;
        return !playing;
      });
  };

  const displayedDurationMs =
    useIntroTimelinePreview && introPreview
      ? introPreview.durationMs
      : playbackScope === "INTRO"
        ? introDurationMs
        : timelineDurationMs;

  const scrubberMinimumMs = 0;

  const scrubberMaximumMs = displayedDurationMs;

  const previewCanvasUnit = 100 / 480;

  const resolvedOverlayPosition = resolveSubtitleCuePosition(
    activeOverlayCue?.position,
    subtitleStyle.verticalPositionPercent,
    854,
    480,
  );

  const overlayAnchor = resolvedOverlayPosition.anchor;

  const overlayStyle = buildOverlayStyle(resolvedOverlayPosition, subtitleStyle, previewCanvasUnit);

  const canGenerate = selectedScopes.some((item) => (item === "INTRO" ? introDurationMs > 0 : timelineDurationMs > 0));

  return {
    handleTimeUpdate,
    togglePlayback,
    displayedDurationMs,
    scrubberMinimumMs,
    scrubberMaximumMs,
    previewCanvasUnit,
    resolvedOverlayPosition,
    overlayAnchor,
    overlayStyle,
    canGenerate,
  };
}
