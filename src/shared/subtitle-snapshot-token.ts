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
  ]);
}
