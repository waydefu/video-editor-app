import { useEffect } from "react";
import type { useStudioState } from "./useStudioState";

type FromStudioState = ReturnType<typeof useStudioState>;

/** Pauses for standalone workspaces and drives the image-segment playback clock. */
export function useStudioPlaybackEffects(
  ctx: Pick<
    FromStudioState,
    | "continuePlaybackRef"
    | "cursor"
    | "imagePlaybackAnchorRef"
    | "playbackRate"
    | "playbackSegments"
    | "previewPlaying"
    | "setCursor"
    | "setPreviewPlaying"
    | "sourceSelection"
    | "standaloneWorkspace"
    | "useIntroTimelinePreview"
    | "videoRef"
  >,
) {
  const {
    continuePlaybackRef,
    cursor,
    imagePlaybackAnchorRef,
    playbackRate,
    playbackSegments,
    previewPlaying,
    setCursor,
    setPreviewPlaying,
    sourceSelection,
    standaloneWorkspace,
    useIntroTimelinePreview,
    videoRef,
  } = ctx;
  useEffect(() => {
    if (!standaloneWorkspace) return;
    continuePlaybackRef.current = false;
    videoRef.current?.pause();
    setPreviewPlaying(false);
  }, [standaloneWorkspace?.id]);

  useEffect(() => {
    if (!previewPlaying || useIntroTimelinePreview || sourceSelection?.asset.kind !== "IMAGE") return;
    imagePlaybackAnchorRef.current = {
      segmentId: sourceSelection.segmentId,
      projectMs: Math.max(sourceSelection.projectStartMs, Math.min(cursor, sourceSelection.ownershipEndMs)),
      wallMs: performance.now(),
    };
    const timer = window.setInterval(() => {
      const anchor = imagePlaybackAnchorRef.current;
      if (!anchor || anchor.segmentId !== sourceSelection.segmentId) return;
      setCursor((current) => {
        const nextClock = Math.max(current, anchor.projectMs + (performance.now() - anchor.wallMs) * playbackRate);
        if (nextClock < sourceSelection.ownershipEndMs) return nextClock;
        const index = playbackSegments.findIndex((item) => item.id === sourceSelection.segmentId);
        const next = playbackSegments[index + 1];
        if (next) {
          continuePlaybackRef.current = true;
          return Math.max(current, next.projectStartMs);
        }
        window.clearInterval(timer);
        setPreviewPlaying(false);
        return sourceSelection.ownershipEndMs;
      });
    }, 50);
    return () => {
      window.clearInterval(timer);
      if (imagePlaybackAnchorRef.current?.segmentId === sourceSelection.segmentId)
        imagePlaybackAnchorRef.current = undefined;
    };
  }, [
    previewPlaying,
    useIntroTimelinePreview,
    sourceSelection?.segmentId,
    sourceSelection?.asset.kind,
    playbackRate,
    playbackSegments,
  ]);
}
