import type { IntroAnalysisResult, ProjectManifest } from "../../../shared/domain";
import { INTRO_MAX_SEGMENTS } from "../../../shared/domain";
import type { useIntroState } from "./useIntroState";
import type { useIntroOperations } from "./useIntroOperations";
import type { useIntroDurationPlan } from "./useIntroDurationPlan";
import type { IntroStudioProps } from "./types";

type FromIntroState = ReturnType<typeof useIntroState>;
type FromIntroOperations = ReturnType<typeof useIntroOperations>;
type FromIntroDurationPlan = ReturnType<typeof useIntroDurationPlan>;

/** Intro analysis run, cancel-aware completion and recent-result application. */
export function useIntroAnalysis(
  ctx: Pick<IntroStudioProps, "videos"> &
    Pick<
      FromIntroState,
      | "baseAssetId"
      | "busyRef"
      | "effectiveTargetDurationMs"
      | "introPrompt"
      | "projectRef"
      | "setAnalysis"
      | "setAnalysisAppliedAt"
      | "setAnalyzing"
      | "setCancelling"
      | "setError"
      | "setNotice"
      | "setProgress"
    > &
    Pick<FromIntroOperations, "applyProject" | "beginOperation"> &
    Pick<FromIntroDurationPlan, "readDurationPlan" | "saveDurationPlan">,
) {
  const {
    applyProject,
    baseAssetId,
    beginOperation,
    busyRef,
    effectiveTargetDurationMs,
    introPrompt,
    projectRef,
    readDurationPlan,
    saveDurationPlan,
    setAnalysis,
    setAnalysisAppliedAt,
    setAnalyzing,
    setCancelling,
    setError,
    setNotice,
    setProgress,
    videos,
  } = ctx;
  const applyCompletedAnalysis = async (
    result: IntroAnalysisResult,
    targetDurationMs: number,
    isCurrent: () => boolean,
  ): Promise<ProjectManifest | undefined> => {
    const refreshed = await window.sourceApp.getProject();
    if (!isCurrent()) return;
    const activeAssetIds = new Set(videos.map((video) => video.id));
    const preserved = refreshed.introSegments.filter(
      (segment) => segment.origin === "MANUAL" || !activeAssetIds.has(segment.assetId),
    );
    const candidates = result.suggestions.filter((segment) => !refreshed.introExcludedSegmentIds.includes(segment.id));
    const next = [...preserved];
    let usedMs = next.reduce((sum, segment) => sum + segment.outMs - segment.inMs, 0);
    for (const candidate of candidates) {
      const durationMs = candidate.outMs - candidate.inMs;
      if (
        next.length >= INTRO_MAX_SEGMENTS ||
        usedMs + durationMs > targetDurationMs ||
        next.some((segment) => segment.id === candidate.id)
      )
        continue;
      next.push(candidate);
      usedMs += durationMs;
    }
    const updated = await window.sourceApp.setIntroSegments(next);
    if (!isCurrent()) return;
    applyProject(updated);
    setAnalysis(result);
    setAnalysisAppliedAt(result.generatedAt);
    setNotice(
      result.analysisMode === "OPENAI_STORY_MATCH"
        ? `已套用最近 ${result.cloudAnalyzedCount ?? 0} 段 OpenAI 人物／事件／故事比對。`
        : "已套用最近一次片頭分析候選；請逐段確認。",
    );
    return updated;
  };

  const runAnalysis = async () => {
    if (busyRef.current) return;
    const analysisVideos = baseAssetId ? videos.filter((video) => video.id === baseAssetId) : videos;
    if (!analysisVideos.length) {
      setError(
        baseAssetId
          ? "指定的基底影片目前不在可分析的正片影片中，請重新選擇。"
          : "正片目前沒有可供自動分析的影片；仍可用下方按鈕手動加入影片或照片。",
      );
      return;
    }
    setError(undefined);
    setNotice(undefined);
    const plan = readDurationPlan();
    if (!plan) return;
    const operation = beginOperation();
    if (!operation) return;
    try {
      const updatedDirection = await window.sourceApp.setAiStoryContext({
        ...projectRef.current.aiStoryContext,
        introPrompt: introPrompt.trim(),
        introBaseAssetId: baseAssetId || undefined,
      });
      if (!operation.isCurrent()) return;
      applyProject(updatedDirection);
      if (!(await saveDurationPlan(plan, operation.isCurrent))) return;
      if (!operation.isCurrent()) return;
      setAnalyzing(true);
      setCancelling(false);
      setAnalysis(undefined);
      setProgress({ phase: "PREPARING", processed: 0, total: analysisVideos.length });
      const result = await window.sourceApp.analyzeIntro(
        analysisVideos.map((video) => video.id),
        plan.targetDurationMs,
        plan.maxSegmentDurationMs,
      );
      if (!operation.isCurrent()) return;
      const updated = await applyCompletedAnalysis(result, plan.targetDurationMs, operation.isCurrent);
      if (!updated || !operation.isCurrent()) return;
      setNotice(
        result.analysisMode === "OPENAI_STORY_MATCH"
          ? `已完成 ${result.cloudAnalyzedCount ?? 0} 段 OpenAI 人物／事件／故事比對。`
          : "已完成本機候選挑選；OpenAI 語意比對未完成，請查看原因。",
      );
      if (!updated.introSegments.length) setError("沒有產生可用建議；請確認影片 codec 與時長資訊，或手動加入素材。");
    } catch (reason) {
      if (!operation.isCurrent()) return;
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(message.includes("取消") ? "精彩片頭分析已取消。" : message);
    } finally {
      if (operation.isCurrent()) {
        setAnalyzing(false);
        setCancelling(false);
        setProgress(undefined);
      }
      operation.finish();
    }
  };

  const applyRecentAnalysis = async (result: IntroAnalysisResult) => {
    const operation = beginOperation();
    if (!operation) return;
    setError(undefined);
    setNotice(undefined);
    try {
      await applyCompletedAnalysis(result, effectiveTargetDurationMs, operation.isCurrent);
    } catch (reason) {
      if (operation.isCurrent()) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      operation.finish();
    }
  };

  return { applyCompletedAnalysis, runAnalysis, applyRecentAnalysis };
}
