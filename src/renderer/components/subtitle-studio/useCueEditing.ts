import { nextSelectedCueIds, swapCuePlacements } from "./cue-operations";
import type { SubtitleCue, SubtitleCueReviewStatus, SubtitleTimelineScope } from "../../../shared/domain";
import {
  SUBTITLE_WRAP_MANUAL_MAX,
  SUBTITLE_WRAP_MANUAL_MIN,
  defaultSubtitleLineWidth,
  nudgeSubtitleCuePosition,
} from "../../../shared/subtitle-text";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import { cueScope } from "./helpers";
import type { useStudioState } from "./useStudioState";
import type { useCuePersistence } from "./useCuePersistence";
import type { SubtitleStudioProps } from "./types";
import { useConfirm } from "../../ui/ConfirmProvider";

type FromStudioState = ReturnType<typeof useStudioState>;
type FromCuePersistence = ReturnType<typeof useCuePersistence>;

/** Per-cue editing actions: line width, position, add, delete, confirm, move and selection. */
export function useCueEditing(
  ctx: Pick<SubtitleStudioProps, "timelineDurationMs"> &
    Pick<
      FromStudioState,
      | "allVisibleConfirmed"
      | "buildingPreview"
      | "busy"
      | "cues"
      | "cursor"
      | "generating"
      | "introDurationMs"
      | "lineWidthCueId"
      | "lineWidthDraft"
      | "overlappingIds"
      | "reviewableVisibleCues"
      | "scope"
      | "selected"
      | "selectedIds"
      | "selectionAnchorId"
      | "setCues"
      | "setCursor"
      | "setError"
      | "setLineWidthCueId"
      | "setLineWidthDraft"
      | "setLocalDirty"
      | "setPositionCueId"
      | "setSelectedId"
      | "setSelectedIds"
      | "subtitleStyle"
      | "visibleCues"
    > &
    Pick<FromCuePersistence, "persistCueList">,
) {
  const confirm = useConfirm();
  const {
    allVisibleConfirmed,
    buildingPreview,
    busy,
    cues,
    cursor,
    generating,
    introDurationMs,
    lineWidthCueId,
    lineWidthDraft,
    overlappingIds,
    persistCueList,
    reviewableVisibleCues,
    scope,
    selected,
    selectedIds,
    selectionAnchorId,
    setCues,
    setCursor,
    setError,
    setLineWidthCueId,
    setLineWidthDraft,
    setLocalDirty,
    setPositionCueId,
    setSelectedId,
    setSelectedIds,
    subtitleStyle,
    timelineDurationMs,
    visibleCues,
  } = ctx;
  const openLineWidthEditor = (cue: SubtitleCue) => {
    setLineWidthCueId(cue.id);
    setLineWidthDraft(String(cue.lineWidthChars ?? defaultSubtitleLineWidth(cue.text)));
    setError(undefined);
  };

  const saveLineWidth = async (automatic = false) => {
    const cue = cues.find((item) => item.id === lineWidthCueId);
    if (!cue) return;
    const parsed = Math.floor(Number(lineWidthDraft));
    if (
      !automatic &&
      (!Number.isInteger(parsed) || parsed < SUBTITLE_WRAP_MANUAL_MIN || parsed > SUBTITLE_WRAP_MANUAL_MAX)
    ) {
      setError(`單筆字幕每行字數必須是 ${SUBTITLE_WRAP_MANUAL_MIN}–${SUBTITLE_WRAP_MANUAL_MAX} 的整數。`);
      return;
    }
    const next = cues.map((item) =>
      item.id === cue.id ? { ...item, lineWidthChars: automatic ? undefined : parsed, userEdited: true } : item,
    );
    if (
      await persistCueList(
        next,
        automatic
          ? `這筆字幕已恢復自動行寬（目前 ${defaultSubtitleLineWidth(cue.text)} 字／行）並立即保存。`
          : `這筆字幕已改為每行 ${parsed} 字並立即保存。`,
      )
    )
      setLineWidthCueId(undefined);
  };

  const openPositionEditor = (cue: SubtitleCue) => {
    setSelectedId(cue.id);
    setSelectedIds(new Set([cue.id]));
    selectionAnchorId.current = cue.id;
    setPositionCueId(cue.id);
    setError(undefined);
  };

  const nudgePositionAndSave = async (id: string, direction: "UP" | "DOWN" | "LEFT" | "RIGHT", largeStep = false) => {
    if (busy || generating || buildingPreview) return;
    const cue = cues.find((item) => item.id === id);
    if (!cue) return;
    const position = nudgeSubtitleCuePosition(
      cue.position,
      subtitleStyle.verticalPositionPercent,
      direction,
      largeStep,
    );
    const next = cues.map((item) => (item.id === id ? { ...item, position, userEdited: true } : item));
    await persistCueList(next, `這筆字幕位置已調整為 X ${position.xPercent}%／Y ${position.yPercent}% 並立即保存。`);
  };

  const resetPositionAndSave = async (id: string) => {
    if (busy || generating || buildingPreview) return;
    const next = cues.map((item) => (item.id === id ? { ...item, position: undefined, userEdited: true } : item));
    await persistCueList(next, "這筆字幕已恢復畫面中央／全域高低位置並立即保存。");
  };

  const handlePositionKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>, id: string) => {
    const target = event.target;
    if (target instanceof Element && target.matches("input, textarea, select, [contenteditable='true']")) return;
    const direction =
      event.key === "ArrowUp"
        ? "UP"
        : event.key === "ArrowDown"
          ? "DOWN"
          : event.key === "ArrowLeft"
            ? "LEFT"
            : event.key === "ArrowRight"
              ? "RIGHT"
              : undefined;
    if (!direction) return;
    event.preventDefault();
    void nudgePositionAndSave(id, direction, event.shiftKey);
  };

  const add = () => {
    const timelineScope: SubtitleTimelineScope =
      scope.intro && !scope.main ? "INTRO" : selected ? cueScope(selected) : "MAIN";
    const durationMs = timelineScope === "INTRO" ? introDurationMs : timelineDurationMs;
    const start = Math.min(cursor, Math.max(0, durationMs - 100));
    const end = Math.min(durationMs, start + 2_000);
    const cue: SubtitleCue = {
      id: crypto.randomUUID(),
      startMs: start,
      endMs: Math.max(start + 100, end),
      text: "新字幕",
      timelineScope,
      origin: "MANUAL",
      reviewStatus: "CONFIRMED",
    };
    setLocalDirty(true);
    setCues((current) =>
      [...current, cue].sort((a, b) => cueScope(a).localeCompare(cueScope(b)) || a.startMs - b.startMs),
    );
    setSelectedId(cue.id);
  };

  const deleteCueIds = async (ids: Set<string>, label: string) => {
    if (!ids.size || busy || generating || buildingPreview) return;
    const proceed = await confirm({
      title: `刪除${label}？`,
      message: "只會從專案字幕清單移除，不會刪除任何影片或代理檔。",
      confirmLabel: "刪除字幕",
      cancelLabel: "保留",
      tone: "danger",
    });
    if (!proceed) return;
    const next = cues.filter((cue) => !ids.has(cue.id));
    const nextSelected = visibleCues.find((cue) => !ids.has(cue.id));
    const updated = await persistCueList(
      next,
      `${ids.size === 1 ? "已刪除該筆字幕" : `已刪除${label}`}並保存；影片、照片與代理檔保持不變。`,
    );
    if (!updated) return;
    setSelectedId(nextSelected?.id);
    setSelectedIds(nextSelected ? new Set([nextSelected.id]) : new Set());
    selectionAnchorId.current = nextSelected?.id;
  };

  const deleteSelectedCue = async () => {
    if (!selected) return;
    await deleteCueIds(new Set([selected.id]), `這筆${cueScope(selected) === "INTRO" ? "片頭" : "正片"}字幕`);
  };

  const cancelConfirmation = async () => {
    if (!selectedIds.size || busy || generating || buildingPreview) return;
    setLocalDirty(true);
    const next = cues.map((cue) => (selectedIds.has(cue.id) ? { ...cue, reviewStatus: "DRAFT" as const } : cue));
    await persistCueList(next, `已取消 ${selectedIds.size} 筆字幕的確認狀態並立即保存；內容仍保留。`);
  };

  const confirmSelected = async () => {
    if (!selectedIds.size || busy || generating || buildingPreview) return;
    const blocked = [...selectedIds].filter((id) => overlappingIds.has(id));
    setLocalDirty(true);
    const next = cues.map((cue) =>
      selectedIds.has(cue.id) && !overlappingIds.has(cue.id) ? { ...cue, reviewStatus: "CONFIRMED" as const } : cue,
    );
    await persistCueList(
      next,
      blocked.length
        ? `已確認並保存 ${selectedIds.size - blocked.length} 筆；另有 ${blocked.length} 筆仍重疊並保持待確認。`
        : `已確認並立即保存 ${selectedIds.size} 筆字幕。`,
    );
  };

  const toggleAllConfirmation = async () => {
    if (!reviewableVisibleCues.length || busy || generating || buildingPreview) return;
    const nextStatus: SubtitleCueReviewStatus = allVisibleConfirmed ? "DRAFT" : "CONFIRMED";
    setLocalDirty(true);
    const next = cues.map((cue) =>
      reviewableVisibleCues.some((visible) => visible.id === cue.id) &&
      (nextStatus !== "CONFIRMED" || !overlappingIds.has(cue.id))
        ? { ...cue, reviewStatus: nextStatus }
        : cue,
    );
    await persistCueList(
      next,
      nextStatus === "CONFIRMED"
        ? overlappingIds.size
          ? `已確認並保存所有未重疊字幕；${overlappingIds.size} 筆紅框字幕保持待確認。`
          : `已全部確認並立即保存目前範圍的 ${reviewableVisibleCues.length} 筆字幕。`
        : `已全部取消確認並立即保存目前範圍的 ${reviewableVisibleCues.length} 筆字幕。`,
    );
  };

  const moveCueAndSave = async (id: string, direction: -1 | 1) => {
    if (busy || generating || buildingPreview) return;
    const currentCue = cues.find((cue) => cue.id === id);
    if (!currentCue) return;
    if (currentCue.reviewStatus === "REJECTED") return;
    const scoped = visibleCues.filter(
      (cue) => cueScope(cue) === cueScope(currentCue) && cue.reviewStatus !== "REJECTED",
    );
    const currentIndex = scoped.findIndex((cue) => cue.id === id);
    const neighbor = scoped[currentIndex + direction];
    if (!neighbor) return;
    const next = swapCuePlacements(cues, currentCue, neighbor);
    setLocalDirty(true);
    const updated = await persistCueList(
      next,
      `已將這筆字幕${direction < 0 ? "上移" : "下移"}到相鄰時間位置並立即保存；交換位置的兩筆已改回待確認。`,
    );
    if (!updated) return;
    const moved = updated.subtitleCues.find((cue) => cue.id === id);
    setSelectedId(id);
    setSelectedIds(new Set([id]));
    selectionAnchorId.current = id;
    setCursor(moved?.startMs ?? 0);
  };

  const deleteSelectedCues = async () => {
    await deleteCueIds(selectedIds, `選取的 ${selectedIds.size} 筆字幕`);
  };

  const selectCue = (cue: SubtitleCue, event?: ReactMouseEvent<HTMLButtonElement>) => {
    const nextIds = nextSelectedCueIds(visibleCues, selectionAnchorId.current, cue, Boolean(event?.shiftKey));
    setSelectedIds(nextIds);
    if (!event?.shiftKey) selectionAnchorId.current = cue.id;
    setSelectedId(cue.id);
  };

  return {
    openLineWidthEditor,
    saveLineWidth,
    openPositionEditor,
    nudgePositionAndSave,
    resetPositionAndSave,
    handlePositionKeyDown,
    add,
    deleteCueIds,
    deleteSelectedCue,
    cancelConfirmation,
    confirmSelected,
    toggleAllConfirmation,
    moveCueAndSave,
    deleteSelectedCues,
    selectCue,
  };
}
