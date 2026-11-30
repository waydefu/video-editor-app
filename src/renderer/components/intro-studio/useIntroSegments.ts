import { manualSuggestion, reorderForDrag, swapSuggestions } from "./helpers";
import { INTRO_EDIT_MIN_SEGMENT_MS, INTRO_MAX_SEGMENTS } from "../../../shared/domain";
import type { ColorPresetId, IntroSuggestion } from "../../../shared/domain";
import type { useIntroState } from "./useIntroState";
import type { useIntroOperations } from "./useIntroOperations";
import type { useIntroDurationPlan } from "./useIntroDurationPlan";
import type { IntroStudioProps } from "./types";

type FromIntroState = ReturnType<typeof useIntroState>;
type FromIntroOperations = ReturnType<typeof useIntroOperations>;
type FromIntroDurationPlan = ReturnType<typeof useIntroDurationPlan>;

/** Add, import, trim, reorder (menu and drag), thumbnails and colour settings. */
export function useIntroSegments(
  ctx: Pick<IntroStudioProps, "project"> &
    Pick<
      FromIntroState,
      | "assetById"
      | "busyRef"
      | "introDragOrderRef"
      | "introDraggedIdRef"
      | "manualAssetId"
      | "projectRef"
      | "selected"
      | "setDragTargetSuggestionId"
      | "setDraggingSuggestionId"
      | "setError"
      | "setImporting"
      | "setIntroThumbnails"
      | "setMoreMenuSegmentId"
      | "setNotice"
      | "setPreviewRetry"
      | "setSelectedId"
      | "setSuggestions"
      | "setThumbnailErrors"
      | "setThumbnailReloadRevision"
      | "suggestions"
      | "videoRef"
    > &
    Pick<FromIntroOperations, "applyProject" | "beginOperation" | "mutateProject" | "persistSuggestions"> &
    Pick<FromIntroDurationPlan, "readDurationPlan">,
) {
  const {
    applyProject,
    assetById,
    beginOperation,
    busyRef,
    introDragOrderRef,
    introDraggedIdRef,
    manualAssetId,
    mutateProject,
    persistSuggestions,
    project,
    projectRef,
    readDurationPlan,
    selected,
    setDragTargetSuggestionId,
    setDraggingSuggestionId,
    setError,
    setImporting,
    setIntroThumbnails,
    setMoreMenuSegmentId,
    setNotice,
    setPreviewRetry,
    setSelectedId,
    setSuggestions,
    setThumbnailErrors,
    setThumbnailReloadRevision,
    suggestions,
    videoRef,
  } = ctx;
  const addExistingAsset = async (assetId = manualAssetId) => {
    if (busyRef.current) return;
    setError(undefined);
    setNotice(undefined);
    const plan = readDurationPlan();
    if (!plan) return;
    const operation = beginOperation();
    if (!operation) return;
    try {
      if (!assetId) throw new Error("請先選擇要加入片頭的影片或照片。");
      const ready = await window.sourceApp.ensureMetadata(assetId);
      if (!operation.isCurrent()) return;
      const segment = manualSuggestion(ready, plan.maxSegmentDurationMs);
      const current = projectRef.current.introSegments;
      const usedMs = current.reduce((sum, item) => sum + item.outMs - item.inMs, 0);
      if (current.length >= INTRO_MAX_SEGMENTS) throw new Error(`片頭最多只能保留 ${INTRO_MAX_SEGMENTS} 段。`);
      if (usedMs + segment.outMs - segment.inMs > plan.targetDurationMs)
        throw new Error("加入後會超過目前片頭最長時間；請先增加上限或縮短其他片段。");
      const updated = await window.sourceApp.setIntroSegments([...current, segment]);
      if (!operation.isCurrent()) return;
      applyProject(updated);
      setSelectedId(segment.id);
      setNotice(`已把「${ready.fileName}」加入片頭；來源檔保持唯讀。`);
    } catch (reason) {
      if (operation.isCurrent()) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      operation.finish();
    }
  };

  const chooseIntroFiles = async () => {
    if (busyRef.current) return;
    setError(undefined);
    setNotice(undefined);
    const plan = readDurationPlan();
    if (!plan) return;
    const operation = beginOperation();
    if (!operation) return;
    setImporting(true);
    try {
      const result = await window.sourceApp.chooseIntroFiles();
      if (!operation.isCurrent() || result.cancelled) return;
      applyProject(result.project);
      if (!result.addedAssetIds.length) {
        setNotice(
          result.duplicateCount
            ? "選取檔案已在專案中，請從『專案既有素材』選擇加入片頭。"
            : "沒有加入可用的影片或照片。",
        );
        return;
      }
      const next = [...result.project.introSegments];
      let usedMs = next.reduce((sum, segment) => sum + segment.outMs - segment.inMs, 0);
      let lastAddedId: string | undefined;
      for (const assetId of result.addedAssetIds) {
        if (next.length >= INTRO_MAX_SEGMENTS) break;
        const ready = await window.sourceApp.ensureMetadata(assetId);
        if (!operation.isCurrent()) return;
        const segment = manualSuggestion(ready, plan.maxSegmentDurationMs);
        const durationMs = segment.outMs - segment.inMs;
        if (usedMs + durationMs > plan.targetDurationMs) break;
        next.push(segment);
        usedMs += durationMs;
        lastAddedId = segment.id;
      }
      if (!lastAddedId) throw new Error("新素材加入後會超過目前片頭最長時間，請先增加上限。");
      const updated = await window.sourceApp.setIntroSegments(next);
      if (!operation.isCurrent()) return;
      applyProject(updated);
      setSelectedId(lastAddedId);
      setNotice(
        `已加入 ${next.length - result.project.introSegments.length} 個手動片頭片段；既有片段範圍與片頭目標時間都沒有重算，新來源也保留在專案待決定區。`,
      );
    } catch (reason) {
      if (operation.isCurrent()) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (operation.isCurrent()) setImporting(false);
      operation.finish();
    }
  };

  const updateSuggestion = (id: string, inMs: number, outMs: number, changed?: "IN" | "OUT") => {
    if (busyRef.current) return;
    setSuggestions((current) => current.map((item) => (item.id === id ? { ...item, inMs, outMs } : item)));
    const player = videoRef.current;
    if (player && selected?.id === id && changed) player.pause();
  };

  const persistSuggestionRange = async (id: string, inMs: number, outMs: number) => {
    const existing = projectRef.current.introSegments.find((item) => item.id === id);
    if (!existing || (existing.inMs === inMs && existing.outMs === outMs)) return;
    const operation = beginOperation();
    if (!operation) return;
    const { isCurrent } = operation;
    setError(undefined);
    try {
      await persistSuggestions(
        suggestions.map((item) => (item.id === id ? { ...item, inMs, outMs } : item)),
        isCurrent,
        id,
      );
      if (isCurrent()) setPreviewRetry((value) => value + 1);
    } catch (reason) {
      if (!isCurrent()) return;
      setError(reason instanceof Error ? reason.message : String(reason));
      if (!isCurrent()) return;
      try {
        const refreshed = await window.sourceApp.getProject();
        if (isCurrent()) applyProject(refreshed);
      } catch {
        // Keep the original mutation error visible if recovery also fails.
      }
    } finally {
      operation.finish();
    }
  };

  const changeSegmentSeconds = (item: IntroSuggestion, rawSeconds: number) => {
    if (!Number.isFinite(rawSeconds)) return;
    const asset = assetById.get(item.assetId);
    const sourceMaximum = asset?.kind === "VIDEO" ? (asset.mediaInfo?.durationMs ?? item.outMs) / 1000 : rawSeconds;
    const desiredMs = Math.round(
      Math.max(INTRO_EDIT_MIN_SEGMENT_MS / 1000, Math.min(sourceMaximum, rawSeconds)) * 1000,
    );
    if (asset?.kind === "IMAGE") updateSuggestion(item.id, 0, desiredMs);
    else {
      const sourceEndMs = asset?.mediaInfo?.durationMs ?? item.outMs;
      const inMs = Math.min(item.inMs, Math.max(0, sourceEndMs - desiredMs));
      updateSuggestion(item.id, inMs, Math.min(sourceEndMs, inMs + desiredMs));
    }
  };

  const moveSuggestion = async (index: number, offset: -1 | 1) => {
    const target = index + offset;
    if (target < 0 || target >= suggestions.length) return;
    const operation = beginOperation();
    if (!operation) return;
    const next = swapSuggestions(suggestions, index, offset)!;
    setError(undefined);
    try {
      await persistSuggestions(next, operation.isCurrent, next[target].id);
      if (!operation.isCurrent()) return;
      setNotice("片頭順序已保存；對應字幕已依疊化秒數同步移動。");
    } catch (reason) {
      if (operation.isCurrent()) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      operation.finish();
    }
  };

  const beginSuggestionDrag = (event: React.DragEvent<HTMLButtonElement>, id: string) => {
    if (busyRef.current) {
      event.preventDefault();
      return;
    }
    introDraggedIdRef.current = id;
    introDragOrderRef.current = [...suggestions];
    setDraggingSuggestionId(id);
    setDragTargetSuggestionId(id);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", id);
  };

  const dragSuggestionOver = (event: React.DragEvent<HTMLElement>, targetId: string) => {
    if (busyRef.current) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const draggedId = introDraggedIdRef.current;
    const current = introDragOrderRef.current ?? suggestions;
    if (!draggedId || draggedId === targetId) return;
    const next = reorderForDrag(current, draggedId, targetId);
    if (!next) return;
    introDragOrderRef.current = next;
    setSuggestions(next);
    setDragTargetSuggestionId(targetId);
  };

  const finishSuggestionDrag = async () => {
    const draggedId = introDraggedIdRef.current;
    const next = introDragOrderRef.current;
    introDraggedIdRef.current = undefined;
    introDragOrderRef.current = undefined;
    setDraggingSuggestionId(undefined);
    setDragTargetSuggestionId(undefined);
    if (!draggedId || !next) return;
    const previousIds = projectRef.current.introSegments.map((item) => item.id).join("|");
    if (next.map((item) => item.id).join("|") === previousIds) return;
    const operation = beginOperation();
    if (!operation) {
      setSuggestions(projectRef.current.introSegments);
      return;
    }
    const { isCurrent } = operation;
    setError(undefined);
    try {
      await persistSuggestions(next, isCurrent, draggedId);
      if (!isCurrent()) return;
      setNotice(
        `已用滑鼠調整片頭順序；目前為第 ${next.findIndex((item) => item.id === draggedId) + 1} 段，對應字幕已依疊化秒數同步移動。`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      if (!isCurrent()) return;
      try {
        const refreshed = await window.sourceApp.getProject();
        if (isCurrent()) applyProject(refreshed);
      } catch {
        // Keep the original mutation error visible if recovery also fails.
      }
    } finally {
      operation.finish();
    }
  };

  const reloadIntroThumbnail = (id: string) => {
    setIntroThumbnails((current) => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setThumbnailErrors((current) => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setThumbnailReloadRevision((current) => current + 1);
    setMoreMenuSegmentId(undefined);
  };

  const saveColorSettings = (introPresetId: ColorPresetId, applyToMain = project.colorSettings.applyToMain) =>
    mutateProject(
      () => window.sourceApp.setProjectColorSettings({ introPresetId, applyToMain }),
      applyToMain ? "色彩預設已套用到片頭與正片輸出。" : "色彩預設已套用到片頭預覽與片頭輸出。",
    );

  return {
    addExistingAsset,
    chooseIntroFiles,
    updateSuggestion,
    persistSuggestionRange,
    changeSegmentSeconds,
    moveSuggestion,
    beginSuggestionDrag,
    dragSuggestionOver,
    finishSuggestionDrag,
    reloadIntroThumbnail,
    saveColorSettings,
  };
}
