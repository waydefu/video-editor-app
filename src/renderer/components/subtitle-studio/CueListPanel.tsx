import { useMemo, useState } from "react";
import type { SubtitleCue } from "../../../shared/domain";
import { formatDuration } from "../../format";
import {
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconCheckCheck,
  IconEllipsis,
  IconPlay,
  IconPlus,
} from "../../ui/icons";
import { MenuButton, type MenuEntry } from "../../ui/MenuButton";
import { CueInlineEditor, type CueInlineEditorModel } from "./CueInlineEditor";
import { cueScope, formatRowTime, statusLabel } from "./helpers";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

type CueFilter = "ALL" | "DRAFT" | "CONFIRMED" | "REJECTED";

const FILTERS: Array<{
  id: CueFilter;
  label: string;
  count(counts: SubtitleStudioModel["counts"], all: number): number;
}> = [
  { id: "ALL", label: "全部", count: (_counts, all) => all },
  { id: "DRAFT", label: "待確認", count: (counts) => counts.draft },
  { id: "CONFIRMED", label: "已確認", count: (counts) => counts.confirmed },
  { id: "REJECTED", label: "已排除", count: (counts) => counts.rejected },
];

const statusOf = (cue: SubtitleCue) => cue.reviewStatus ?? "CONFIRMED";

export type CueListModel = Pick<
  SubtitleStudioModel,
  | "activeOverlayCue"
  | "add"
  | "allVisibleConfirmed"
  | "buildingPreview"
  | "busy"
  | "cancelConfirmation"
  | "confirmReviewAndAdvance"
  | "confirmSelected"
  | "counts"
  | "cueListRef"
  | "cueRowRefs"
  | "cursor"
  | "deleteCueIds"
  | "deleteSelectedCues"
  | "generating"
  | "jumpToCue"
  | "moveCueAndSave"
  | "openLineWidthEditor"
  | "openPositionEditor"
  | "overlappingIds"
  | "reviewQueueIds"
  | "reviewableVisibleCues"
  | "selected"
  | "selectCue"
  | "selectedId"
  | "selectedIds"
  | "selectedTimelineDurationMs"
  | "setStatus"
  | "toggleAllConfirmation"
  | "visibleCues"
> &
  CueInlineEditorModel;

/**
 * One line per cue (index, time, text, status) in a single scroll container. Hovering a row shows
 * 跳到／確認／⋯; the current cue expands inline for editing.
 */
export function CueListPanel(model: CueListModel) {
  const {
    activeOverlayCue,
    add,
    allVisibleConfirmed,
    buildingPreview,
    busy,
    cancelConfirmation,
    confirmReviewAndAdvance,
    confirmSelected,
    counts,
    cueListRef,
    cueRowRefs,
    cursor,
    deleteCueIds,
    deleteSelectedCues,
    generating,
    jumpToCue,
    moveCueAndSave,
    openLineWidthEditor,
    openPositionEditor,
    overlappingIds,
    reviewQueueIds,
    reviewableVisibleCues,
    selected,
    selectCue,
    selectedId,
    selectedIds,
    selectedTimelineDurationMs,
    setStatus,
    toggleAllConfirmation,
    visibleCues,
  } = model;
  const [filter, setFilter] = useState<CueFilter>("ALL");
  const disabled = busy || generating || buildingPreview;
  const rows = visibleCues
    .map((cue, index) => ({ cue, index }))
    .filter(({ cue }) => filter === "ALL" || statusOf(cue) === filter);
  // Per-scope move neighbours, computed once per cue list instead of once per row (was O(n^2) per render).
  const { scopedCounts, scopedIndexById } = useMemo(() => {
    const counts = new Map<string, number>();
    const indexById = new Map<string, number>();
    for (const cue of visibleCues) {
      if (cue.reviewStatus === "REJECTED") continue;
      const scope = cueScope(cue);
      const position = counts.get(scope) ?? 0;
      indexById.set(cue.id, position);
      counts.set(scope, position + 1);
    }
    return { scopedCounts: counts, scopedIndexById: indexById };
  }, [visibleCues]);

  const confirmAndNext = async () => {
    if (!selected) return;
    if (reviewQueueIds.includes(selected.id)) {
      await confirmReviewAndAdvance();
      return;
    }
    if (!(await setStatus(selected.id, "CONFIRMED"))) return;
    const at = visibleCues.findIndex((cue) => cue.id === selected.id);
    const next = visibleCues.slice(at + 1).find((cue) => cue.reviewStatus !== "REJECTED");
    if (next) selectCue(next);
  };

  return (
    <aside className="subtitle-cue-list" data-testid="project-subtitle-cue-list">
      <div className="subtitle-cue-list__head">
        <div className="subtitle-cue-list__bar">
          <div className="subtitle-cue-filter" role="group" aria-label="字幕狀態篩選">
            {FILTERS.map((item) => (
              <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                {item.label} <span>{item.count(counts, visibleCues.length)}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn--quiet btn--sm btn--icon subtitle-cue-add"
            aria-label={`在 ${formatDuration(cursor)} 新增人工字幕`}
            title={`在 ${formatDuration(cursor)} 新增人工字幕`}
            disabled={selectedTimelineDurationMs <= 0}
            onClick={add}
          >
            <IconPlus />
          </button>
          {reviewableVisibleCues.length > 0 && (
            <div className="subtitle-selection-actions" role="toolbar" aria-label="字幕全部操作">
              <button
                type="button"
                className="btn btn--quiet btn--sm"
                aria-label={allVisibleConfirmed ? "全部取消確認並保存" : "全部確認並保存"}
                title={`目前範圍 ${reviewableVisibleCues.length} 筆：${allVisibleConfirmed ? "全部取消確認並保存" : "全部確認並保存"}`}
                disabled={disabled}
                onClick={() => void toggleAllConfirmation()}
              >
                <IconCheckCheck />
                <span className="btn-label">{allVisibleConfirmed ? "全部取消確認" : "全部確認"}</span>
              </button>
            </div>
          )}
        </div>
        {selectedIds.size > 1 && (
          <div className="subtitle-selection-actions is-batch" role="toolbar" aria-label="字幕批次操作">
            <span>已選 {selectedIds.size} 筆</span>
            <button
              type="button"
              className="btn btn--quiet btn--sm"
              aria-label="確認選取並保存"
              disabled={disabled}
              onClick={() => void confirmSelected()}
            >
              <IconCheck />
              確認並保存
            </button>
            <button
              type="button"
              className="btn btn--quiet btn--sm"
              aria-label="取消確認並保存"
              disabled={disabled}
              onClick={() => void cancelConfirmation()}
            >
              取消確認
            </button>
            <button
              type="button"
              className="btn btn--quiet btn--sm btn--danger"
              aria-label="刪除選取"
              disabled={disabled}
              onClick={() => void deleteSelectedCues()}
            >
              刪除
            </button>
          </div>
        )}
      </div>
      <div className="subtitle-cue-scroll" ref={cueListRef}>
        {!visibleCues.length && (
          <div className="empty-mini">
            <strong>所選範圍還沒有字幕</strong>
            <p>可匯入 SRT 字幕檔（UTF-8）、設定故事背景後建立 AI 草稿，或人工新增。</p>
          </div>
        )}
        {visibleCues.length > 0 && !rows.length && <div className="empty-mini">這個狀態目前沒有字幕。</div>}
        {rows.map(({ cue, index }) => {
          const scopedIndex = scopedIndexById.get(cue.id) ?? -1;
          const scopedLength = scopedCounts.get(cueScope(cue)) ?? 0;
          const isCurrent = cue.id === selected?.id;
          const movable = cue.reviewStatus !== "REJECTED";
          const menu: MenuEntry[] = [
            {
              id: "up",
              label: "上移",
              icon: <IconArrowUp />,
              disabled: disabled || !movable || scopedIndex <= 0,
              onSelect: () => void moveCueAndSave(cue.id, -1),
            },
            {
              id: "down",
              label: "下移",
              icon: <IconArrowDown />,
              disabled: disabled || !movable || scopedIndex >= scopedLength - 1,
              onSelect: () => void moveCueAndSave(cue.id, 1),
            },
            { id: "width", label: "行寬", disabled, onSelect: () => openLineWidthEditor(cue) },
            { id: "position", label: "位置", disabled, onSelect: () => openPositionEditor(cue) },
            { id: "sep", kind: "separator" },
            {
              id: "draft",
              label: "改回待確認",
              disabled: busy || cue.reviewStatus === "DRAFT",
              onSelect: () => void setStatus(cue.id, "DRAFT"),
            },
            {
              id: "reject",
              label: "排除",
              disabled: busy || cue.reviewStatus === "REJECTED",
              onSelect: () => void setStatus(cue.id, "REJECTED"),
            },
            {
              id: "delete",
              label: "刪除",
              disabled,
              onSelect: () =>
                void deleteCueIds(new Set([cue.id]), `這筆${cueScope(cue) === "INTRO" ? "片頭" : "正片"}字幕`),
            },
          ];
          return (
            <div
              className={`subtitle-cue-row status-${statusOf(cue)}${cue.id === activeOverlayCue?.id ? " is-active" : ""}${
                isCurrent ? " is-current" : ""
              }${selectedIds.has(cue.id) && selectedIds.size > 1 ? " is-selected" : ""}${
                overlappingIds.has(cue.id) ? " has-time-overlap" : ""
              }`}
              key={cue.id}
              ref={(node) => {
                if (node) cueRowRefs.current.set(cue.id, node);
                else cueRowRefs.current.delete(cue.id);
              }}
              data-cue-id={cue.id}
              onDoubleClick={() => jumpToCue(cue)}
            >
              <div className="subtitle-cue-line">
                <button
                  type="button"
                  className="subtitle-cue-select"
                  aria-label={`選取字幕 ${cue.text}`}
                  aria-pressed={selectedIds.has(cue.id)}
                  title="點一下選取；按住 Shift 可連續複選"
                  onClick={(event) => selectCue(cue, event)}
                >
                  {String(index + 1).padStart(3, "0")}
                </button>
                <button
                  type="button"
                  className="subtitle-cue-main"
                  aria-current={isCurrent || undefined}
                  title="點一下展開編輯；連點兩下跳到這筆"
                  onClick={() => selectCue(cue)}
                >
                  <time>
                    {formatRowTime(cue.startMs)} – {formatRowTime(cue.endMs)}
                  </time>
                  <span className="subtitle-cue-text">{cue.text}</span>
                </button>
                <em>{overlappingIds.has(cue.id) ? "時間重疊" : statusLabel(cue.reviewStatus)}</em>
                <div className="subtitle-cue-row-actions" role="group" aria-label={`第 ${index + 1} 筆字幕快速操作`}>
                  <button
                    type="button"
                    className="btn btn--quiet btn--sm btn--icon"
                    aria-label={`跳到第 ${index + 1} 筆字幕`}
                    title="跳到：明確跳到這筆字幕的開始時間"
                    disabled={disabled}
                    onClick={() => jumpToCue(cue)}
                  >
                    <IconPlay />
                  </button>
                  <button
                    type="button"
                    className="btn btn--quiet btn--sm btn--icon"
                    aria-label={`確認並保存第 ${index + 1} 筆字幕`}
                    title="確認並保存"
                    disabled={disabled || overlappingIds.has(cue.id)}
                    onClick={() => void setStatus(cue.id, "CONFIRMED")}
                  >
                    <IconCheck />
                  </button>
                  <MenuButton
                    label={`更多操作：第 ${index + 1} 筆字幕`}
                    iconOnly
                    align="end"
                    icon={<IconEllipsis />}
                    items={menu}
                    triggerClassName="btn btn--quiet btn--sm btn--icon"
                  />
                </div>
              </div>
              {isCurrent && (
                <CueInlineEditor
                  cue={cue}
                  index={index}
                  canMoveUp={scopedIndex > 0}
                  canMoveDown={scopedIndex >= 0 && scopedIndex < scopedLength - 1}
                  confirmAndNext={() => void confirmAndNext()}
                  model={model}
                />
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
