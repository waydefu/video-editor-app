import type { ProjectManifest } from "./domain";

/** True when clip order or trims changed after the subtitles of this scope were last confirmed. */
export function projectScopeNeedsReview(project: ProjectManifest, scope: "MAIN" | "INTRO"): boolean {
  const timelineRevision =
    scope === "INTRO"
      ? (project.introTimelineRevision ?? project.timelineRevision)
      : (project.mainTimelineRevision ?? project.timelineRevision);
  const reviewRevision =
    scope === "INTRO"
      ? (project.introSubtitleReviewRevision ?? project.subtitleTimelineRevision)
      : (project.mainSubtitleReviewRevision ?? project.subtitleTimelineRevision);
  return timelineRevision !== reviewRevision;
}
