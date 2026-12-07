import type { IntroAnalyzer } from "../services/intro-analyzer";
import type { ProjectStore } from "../services/project-store";
import type { BackgroundJobRegistry } from "./background-jobs";
import type { TypedIpcMain } from "./typed";
import { sendIpcEvent } from "./typed";

export interface IntroIpcDeps {
  ipcMain: TypedIpcMain;
  store: ProjectStore;
  backgroundJobs: BackgroundJobRegistry;
  introAnalyzer: IntroAnalyzer;
}

export interface IntroIpcStatus {
  hasActiveIntroAnalysis: () => boolean;
}

/** AI highlight-intro analysis (single-flight, cancellable). */
export function registerIntroIpc(deps: IntroIpcDeps): IntroIpcStatus {
  const { ipcMain, store, backgroundJobs, introAnalyzer } = deps;
  const { begin: beginBackgroundJob, update: updateBackgroundJob, finish: finishBackgroundJob } = backgroundJobs;

  let introController: AbortController | undefined;
  ipcMain.handleProject(
    "intro:analyze",
    async (event, assetIds: string[], maxDurationMs: number, maxSegmentDurationMs: number) => {
      if (introController) throw new Error("精彩片頭分析已在進行中。");
      if (!Array.isArray(assetIds) || !Number.isFinite(maxDurationMs) || !Number.isFinite(maxSegmentDurationMs))
        throw new Error("片頭分析要求格式無效。");
      const controller = new AbortController();
      introController = controller;
      const backgroundJobId = beginBackgroundJob("INTRO_ANALYSIS", "AI 精彩片頭建議");
      const cancelIfRendererCloses = () => controller.abort();
      event.sender.once("destroyed", cancelIfRendererCloses);
      try {
        const result = await introAnalyzer.analyze(
          assetIds,
          controller.signal,
          (progress) => {
            updateBackgroundJob(backgroundJobId, {
              percent: progress.total ? Math.round((progress.processed / progress.total) * 100) : 0,
              detail: progress.currentName ?? progress.phase,
            });
            if (!event.sender.isDestroyed()) sendIpcEvent(event.sender, "intro:analysis-progress", progress);
          },
          maxDurationMs,
          maxSegmentDurationMs,
        );
        await store.setIntroAnalysisResult(result);
        finishBackgroundJob(backgroundJobId, "COMPLETED", { detail: "片頭分析完成；結果已保存，可重新開啟片頭頁查看" });
        return result;
      } catch (error) {
        finishBackgroundJob(
          backgroundJobId,
          error instanceof Error && error.name === "AbortError" ? "CANCELLED" : "FAILED",
          { error: error instanceof Error ? error.message : String(error) },
        );
        throw error;
      } finally {
        event.sender.removeListener("destroyed", cancelIfRendererCloses);
        if (introController === controller) introController = undefined;
      }
    },
  );
  ipcMain.handle("intro:cancel-analysis", () => introController?.abort());
  return { hasActiveIntroAnalysis: () => Boolean(introController) };
}
