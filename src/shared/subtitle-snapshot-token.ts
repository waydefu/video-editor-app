import type { ProjectManifest } from "./domain";

/** A cue-list save may compare its renderer snapshot inside the serialized project write queue. */
export function projectSubtitleSnapshotToken(project: ProjectManifest): string {
  return JSON.stringify([
    project.id,
    project.timelineRevision,
    project.subtitleTimelineRevision,
    project.mainTimelineRevision,
    project.mainSubtitleReviewRevision,
    project.introTimelineRevision,
    project.introSubtitleReviewRevision,
    project.subtitleCues,
    // Undo restores the old revision counter; a divergent edit may reuse that
    // number. Compare visual timeline inputs too, not counters alone.
    project.timelineOrder,
    project.timelineTransitionSeconds,
    (project.introSegments ?? []).map(({ id, assetId, inMs, outMs }) => [id, assetId, inMs, outMs]),
    (project.mediaInsertions ?? []).map(
      ({ id, anchorVideoAssetId, insertedAssetId, atMs, sourceInMs, sourceOutMs, sequenceIndex }) => [
        id,
        anchorVideoAssetId,
        insertedAssetId,
        atMs,
        sourceInMs,
        sourceOutMs,
        sequenceIndex,
      ],
    ),
    (project.sources ?? []).map(
      ({
        id,
        sourcePath,
        fileModifiedAt,
        sizeBytes,
        mediaInfo,
        previewRange,
        imageDurationMs,
        mainExclusionRanges,
        zoomSegments,
      }) => [
        id,
        sourcePath,
        fileModifiedAt,
        sizeBytes,
        mediaInfo?.durationMs,
        previewRange,
        imageDurationMs,
        mainExclusionRanges,
        zoomSegments,
      ],
    ),
    project.colorSettings,
  ]);
}
