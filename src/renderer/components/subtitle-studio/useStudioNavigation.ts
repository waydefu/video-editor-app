import { buildSubtitlePlaybackSegments, playbackSegmentAt, projectClockToSourceMs } from "../../subtitle-playback";
import type { SubtitleCue } from "../../../shared/domain";
import { cueScope } from "./helpers";
import type { useStudioState } from "./useStudioState";
import type { SubtitleStudioProps } from "./types";

type FromStudioState = ReturnType<typeof useStudioState>;

/** Timeline jumps and follow-resume handling. */
export function useStudioNavigation(
  ctx: Pick<SubtitleStudioProps, "project" | "timelineDurationMs"> &
    Pick<
      FromStudioState,
      | "activeSourcePreview"
      | "continuePlaybackRef"
      | "handoffSegmentIdRef"
      | "introDurationMs"
      | "manualFollowTimerRef"
      | "manualFollowUntilRef"
      | "playbackScope"
      | "playbackSegments"
      | "selectionAnchorId"
      | "setCursor"
      | "setFollowResumeRevision"
      | "setPreviewPlaying"
      | "setSelectedId"
      | "setSelectedIds"
      | "setSourcePlaybackScope"
      | "setUseIntroTimelinePreview"
      | "sourcePlaybackScope"
      | "sourceSelection"
      | "useIntroTimelinePreview"
      | "videoRef"
    >,
) {
  const {
    activeSourcePreview,
    continuePlaybackRef,
    handoffSegmentIdRef,
    introDurationMs,
    manualFollowTimerRef,
    manualFollowUntilRef,
    playbackScope,
    playbackSegments,
    project,
    selectionAnchorId,
    setCursor,
    setFollowResumeRevision,
    setPreviewPlaying,
    setSelectedId,
    setSelectedIds,
    setSourcePlaybackScope,
    setUseIntroTimelinePreview,
    sourcePlaybackScope,
    sourceSelection,
    timelineDurationMs,
    useIntroTimelinePreview,
    videoRef,
  } = ctx;
  const jumpToProjectTime = (timeMs: number, requestedScope = playbackScope, forceSourcePreview = false) => {
    const duration = requestedScope === "INTRO" ? introDurationMs : timelineDurationMs;
    const nextClock = Math.max(0, Math.min(duration, Math.round(timeMs)));
    const requestedSegments =
      requestedScope === playbackScope ? playbackSegments : buildSubtitlePlaybackSegments(project, requestedScope);
    if (requestedScope !== sourcePlaybackScope) setSourcePlaybackScope(requestedScope);
    if (forceSourcePreview) setUseIntroTimelinePreview(false);
    setCursor(nextClock);
    manualFollowUntilRef.current = 0;
    if (manualFollowTimerRef.current !== undefined) window.clearTimeout(manualFollowTimerRef.current);
    setFollowResumeRevision((revision) => revision + 1);
    const segment = playbackSegmentAt(requestedSegments, nextClock);
    const player = videoRef.current;
    continuePlaybackRef.current = false;
    handoffSegmentIdRef.current = undefined;
    if (player && !player.paused) player.pause();
    setPreviewPlaying(false);
    if (player && useIntroTimelinePreview && !forceSourcePreview) player.currentTime = nextClock / 1000;
    else if (player && segment && sourceSelection?.segmentId === segment.id) {
      const previewStartMs =
        activeSourcePreview?.variant === "VIDEO_CLIP_PROXY"
          ? (activeSourcePreview.sourceStartMs ?? segment.sourceStartMs)
          : 0;
      player.currentTime = Math.max(0, (projectClockToSourceMs(segment, nextClock) - previewStartMs) / 1000);
    }
  };

  const returnToCurrentCue = () => {
    manualFollowUntilRef.current = 0;
    if (manualFollowTimerRef.current !== undefined) window.clearTimeout(manualFollowTimerRef.current);
    manualFollowTimerRef.current = undefined;
    setFollowResumeRevision((revision) => revision + 1);
  };

  const jumpToCue = (cue: SubtitleCue) => {
    setSelectedId(cue.id);
    setSelectedIds(new Set([cue.id]));
    selectionAnchorId.current = cue.id;
    jumpToProjectTime(cue.startMs, cueScope(cue), true);
  };

  return { jumpToProjectTime, returnToCurrentCue, jumpToCue };
}
