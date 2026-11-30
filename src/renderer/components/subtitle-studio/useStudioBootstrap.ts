import { useEffect } from "react";
import type { useStudioState } from "./useStudioState";
import type { SubtitleStudioProps } from "./types";

type FromStudioState = ReturnType<typeof useStudioState>;

/** Subscribes to progress events and loads preferences, story context and analysis video. */
export function useStudioBootstrap(
  ctx: Pick<SubtitleStudioProps, "project"> &
    Pick<
      FromStudioState,
      | "setAnalysisVideo"
      | "setPreviewProgress"
      | "setProgress"
      | "setScope"
      | "setSourcePlaybackScope"
      | "setStandaloneWorkspace"
      | "setSubtitleStyle"
      | "setVisualDescription"
      | "setVisualProgress"
      | "setVisualTitle"
    >,
) {
  const {
    project,
    setAnalysisVideo,
    setPreviewProgress,
    setProgress,
    setScope,
    setSourcePlaybackScope,
    setStandaloneWorkspace,
    setSubtitleStyle,
    setVisualDescription,
    setVisualProgress,
    setVisualTitle,
  } = ctx;
  useEffect(() => {
    const offAiProgress = window.sourceApp.onAiAnalysisProgress(setProgress);
    const offPreviewProgress = window.sourceApp.onSubtitlePreviewProgress(setPreviewProgress);
    const offVisualProgress = window.sourceApp.onSubtitleVisualAnalysisProgress?.(setVisualProgress);
    void window.sourceApp
      .getUserPreferences()
      .then((preferences) => {
        setScope(preferences.subtitleGenerationScope);
        setSourcePlaybackScope(preferences.subtitleGenerationScope.main ? "MAIN" : "INTRO");
        setSubtitleStyle(preferences.subtitlePreviewStyle);
      })
      .catch(() => undefined);
    return () => {
      offAiProgress?.();
      offPreviewProgress?.();
      offVisualProgress?.();
    };
  }, []);

  useEffect(() => {
    setVisualTitle(project.aiStoryContext.topic ?? "");
    setVisualDescription(project.aiStoryContext.storySummary ?? "");
  }, [project.id, project.aiStoryContext.topic, project.aiStoryContext.storySummary]);

  useEffect(() => {
    void window.sourceApp
      .getSubtitleAnalysisVideo?.()
      .then(setAnalysisVideo)
      .catch(() => undefined);
    void window.sourceApp
      .getStandaloneSubtitleWorkspace?.()
      .then((workspace) => setStandaloneWorkspace(workspace ?? undefined))
      .catch(() => undefined);
  }, [project.id]);
}
