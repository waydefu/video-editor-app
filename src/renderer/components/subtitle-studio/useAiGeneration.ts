import { cueScope } from "./helpers";
import type { SubtitleVisualAnalysisOptions } from "../../../shared/domain";
import type { useStudioState } from "./useStudioState";
import type { SubtitleStudioProps } from "./types";

type FromStudioState = ReturnType<typeof useStudioState>;

/** AI subtitle generation, intro preview building and visual analysis job control. */
export function useAiGeneration(
  ctx: Pick<SubtitleStudioProps, "onProjectUpdated" | "project"> &
    Pick<
      FromStudioState,
      | "aiRegenerationMode"
      | "deduplicateFrames"
      | "detectSceneChanges"
      | "includeSpeechTranscription"
      | "introDurationMs"
      | "localDirty"
      | "scope"
      | "selectedScopes"
      | "selectionAnchorId"
      | "setBuildingPreview"
      | "setCues"
      | "setCursor"
      | "setError"
      | "setGenerating"
      | "setIntroPreview"
      | "setLocalDirty"
      | "setNotice"
      | "setPreviewError"
      | "setPreviewHistoryRevision"
      | "setPreviewProgress"
      | "setProgress"
      | "setSelectedId"
      | "setSelectedIds"
      | "setStandaloneWorkspace"
      | "setUseIntroTimelinePreview"
      | "setVisualPreflight"
      | "setVisualProgress"
      | "standaloneDraft"
      | "targetCueCount"
      | "visualDensity"
      | "visualDescription"
      | "visualDraftLanguage"
      | "visualIntervalSeconds"
      | "visualPreflight"
      | "visualProvider"
      | "visualSrtPolicy"
      | "visualTitle"
    >,
) {
  const {
    aiRegenerationMode,
    deduplicateFrames,
    detectSceneChanges,
    includeSpeechTranscription,
    introDurationMs,
    localDirty,
    onProjectUpdated,
    project,
    scope,
    selectedScopes,
    selectionAnchorId,
    setBuildingPreview,
    setCues,
    setCursor,
    setError,
    setGenerating,
    setIntroPreview,
    setLocalDirty,
    setNotice,
    setPreviewError,
    setPreviewHistoryRevision,
    setPreviewProgress,
    setProgress,
    setSelectedId,
    setSelectedIds,
    setStandaloneWorkspace,
    setUseIntroTimelinePreview,
    setVisualPreflight,
    setVisualProgress,
    standaloneDraft,
    targetCueCount,
    visualDensity,
    visualDescription,
    visualDraftLanguage,
    visualIntervalSeconds,
    visualPreflight,
    visualProvider,
    visualSrtPolicy,
    visualTitle,
  } = ctx;
  const buildIntroPreview = async () => {
    if (!project.introSegments.length) throw new Error("片頭目前沒有片段，無法建立 480P 字幕預覽。");
    setBuildingPreview(true);
    setPreviewProgress({ phase: "PREPARING", percent: 0, outTimeMs: 0, expectedDurationMs: introDurationMs });
    setPreviewError(undefined);
    try {
      const result = await window.sourceApp.buildSubtitleIntroPreview(false);
      setIntroPreview(result);
      setUseIntroTimelinePreview(true);
      setCursor(0);
      setPreviewHistoryRevision((value) => value + 1);
      setNotice(
        `480P 片頭字幕代理已${result.cacheStatus === "HIT" ? "從快取載入" : "產生完成"}；播放時字幕會依時間同步顯示。`,
      );
    } finally {
      setBuildingPreview(false);
      setPreviewProgress(undefined);
    }
  };

  const generate = async () => {
    if (localDirty) {
      setError("請先保存目前尚未確認的字幕修改，再執行 AI 字幕產生，避免覆蓋人工內容。");
      return;
    }
    if (!selectedScopes.length) {
      setError("請至少選擇片頭或正片。");
      return;
    }
    setGenerating(true);
    setError(undefined);
    setNotice(undefined);
    setProgress({ phase: "PREPARING", processed: 0, total: 1 });
    try {
      const result = await window.sourceApp.generateAiSubtitles({
        includeSpeechTranscription,
        scopes: selectedScopes,
        mode: aiRegenerationMode,
        targetCueCount,
      });
      onProjectUpdated(result.project);
      setCues(structuredClone(result.project.subtitleCues));
      setLocalDirty(false);
      const firstGenerated = result.project.subtitleCues.find(
        (cue) => (cue.origin === "AI_SPEECH" || cue.origin === "AI_VISUAL") && selectedScopes.includes(cueScope(cue)),
      );
      setSelectedId(
        firstGenerated?.id ?? result.project.subtitleCues.find((cue) => selectedScopes.includes(cueScope(cue)))?.id,
      );
      setSelectedIds(firstGenerated ? new Set([firstGenerated.id]) : new Set());
      selectionAnchorId.current = firstGenerated?.id;
      setNotice(
        `已由「${result.accountName}」建立 ${result.generatedCount} 筆待確認字幕草稿（知識型畫面 ${result.visualOnlyCount}、語音 ${result.transcribedCount}）。請逐項確認、修改或刪除。`,
      );
      if (scope.intro) {
        try {
          await buildIntroPreview();
        } catch (reason) {
          setPreviewError(
            `字幕草稿已建立，但 480P 片頭代理失敗：${reason instanceof Error ? reason.message : String(reason)}`,
          );
        }
      }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(
        message.includes("取消") || (reason instanceof Error && reason.name === "AbortError")
          ? "AI 字幕分析已取消；未完成的草稿不會寫入專案。"
          : message,
      );
    } finally {
      setGenerating(false);
      setProgress(undefined);
    }
  };

  const startVisualAnalysis = async (confirmed = false) => {
    if (localDirty) {
      setError("請先保存目前尚未確認的字幕修改，再執行 AI 字幕分析，避免覆蓋人工內容。");
      return;
    }
    if (standaloneDraft.dirty || standaloneDraft.busy) {
      setError("請先儲存目前的獨立字幕草稿，再開始新的字幕工作。");
      return;
    }
    const start = window.sourceApp.startSubtitleVisualAnalysis;
    if (!start) {
      setError("目前版本尚未連接字幕視覺分析工作。更新後即可從此處啟動。 ");
      return;
    }
    if (visualSrtPolicy === "CANCEL") {
      setNotice("已依正式 SRT 保護選項取消；沒有啟動分析或修改字幕。");
      return;
    }
    try {
      setError(undefined);
      const options: SubtitleVisualAnalysisOptions = {
        provider: visualProvider,
        intervalSeconds: Math.max(1, Math.min(60, Math.round(visualIntervalSeconds) || 2)),
        density: visualDensity,
        displayLanguage: visualDraftLanguage as SubtitleVisualAnalysisOptions["displayLanguage"],
        detectSceneChanges,
        deduplicateFrames,
        title: visualTitle.trim(),
        description: visualDescription.trim(),
        scopes: selectedScopes,
      };
      if (window.sourceApp.getSubtitleVisualPreflight && !confirmed) {
        setVisualPreflight(await window.sourceApp.getSubtitleVisualPreflight(options));
        return;
      }
      if (visualPreflight) {
        options.analysisMode = visualPreflight.recommendedMode;
        options.srtPolicy = visualSrtPolicy === "BACKUP" ? "BACKUP" : "SAVE_AS";
      }
      setVisualPreflight(undefined);
      setVisualProgress({
        status: "RUNNING",
        rawFrames: 0,
        sceneFrames: 0,
        deduplicatedFrames: 0,
        sentFrames: 0,
        requests: 0,
        elapsedMs: 0,
        tokens: 0,
        cacheHits: 0,
        temporaryBytes: 0,
      });
      const result = await start(options);
      if (result?.workspace) setStandaloneWorkspace(result.workspace);
    } catch (reason) {
      setVisualProgress((current) => ({
        ...current,
        status: "FAILED",
        error: reason instanceof Error ? reason.message : String(reason),
      }));
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const controlVisualAnalysis = async (action: "pause" | "resume" | "cancel") => {
    try {
      const operation =
        action === "pause"
          ? window.sourceApp.pauseSubtitleVisualAnalysis
          : action === "resume"
            ? window.sourceApp.resumeSubtitleVisualAnalysis
            : window.sourceApp.cancelSubtitleVisualAnalysis;
      if (!operation) throw new Error("此版本尚未提供字幕視覺分析工作控制。");
      if (action === "resume") setVisualProgress((current) => ({ ...current, status: "RUNNING", error: undefined }));
      const result = await operation();
      if (result && "workspace" in result && result.workspace) setStandaloneWorkspace(result.workspace);
      if (action === "pause") setVisualProgress((current) => ({ ...current, status: "PAUSED" }));
      if (action === "cancel") setVisualProgress((current) => ({ ...current, status: "CANCELLED" }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  return { buildIntroPreview, generate, startVisualAnalysis, controlVisualAnalysis };
}
