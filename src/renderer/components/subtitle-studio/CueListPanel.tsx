import { cueOrigin, cueScope, formatCueDuration, formatExactCueTime, statusLabel } from "./helpers";
import {
  SUBTITLE_WRAP_MANUAL_MAX,
  SUBTITLE_WRAP_MANUAL_MIN,
  defaultSubtitleLineWidth,
} from "../../../shared/subtitle-text";
import { formatDuration } from "../../format";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Selectable cue rows with per-cue actions. */
export function CueListPanel({
  activeOverlayCue,
  add,
  allVisibleConfirmed,
  buildingPreview,
  busy,
  cancelConfirmation,
  confirmSelected,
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
  patchCue,
  reviewableVisibleCues,
  selectCue,
  selectedId,
  selectedIds,
  selectedTimelineDurationMs,
  setStatus,
  subtitleStyle,
  toggleAllConfirmation,
  visibleCues,
}: Pick<
  SubtitleStudioModel,
  | "activeOverlayCue"
  | "add"
  | "allVisibleConfirmed"
  | "buildingPreview"
  | "busy"
  | "cancelConfirmation"
  | "confirmSelected"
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
  | "patchCue"
  | "reviewableVisibleCues"
  | "selectCue"
  | "selectedId"
  | "selectedIds"
  | "selectedTimelineDurationMs"
  | "setStatus"
  | "subtitleStyle"
  | "toggleAllConfirmation"
  | "visibleCues"
>) {
  return (
    <aside className="subtitle-cue-list" ref={cueListRef} data-testid="project-subtitle-cue-list">
      {!visibleCues.length && (
        <div className="empty-mini">
          <strong>所選範圍還沒有字幕</strong>
          <p>可匯入 SRT 字幕檔（UTF-8）、設定故事背景後建立 AI 草稿，或人工新增。</p>
        </div>
      )}
      {reviewableVisibleCues.length > 0 && (
        <div className="subtitle-selection-actions subtitle-global-actions" role="toolbar" aria-label="字幕全部操作">
          <span>目前範圍 {reviewableVisibleCues.length} 筆</span>
          <button
            type="button"
            disabled={busy || generating || buildingPreview}
            onClick={() => void toggleAllConfirmation()}
          >
            {allVisibleConfirmed ? "全部取消確認並保存" : "全部確認並保存"}
          </button>
        </div>
      )}
      {selectedIds.size > 0 && (
        <div className="subtitle-selection-actions" role="toolbar" aria-label="字幕批次操作">
          <span>已選 {selectedIds.size} 筆</span>
          <button type="button" disabled={busy || generating || buildingPreview} onClick={() => void confirmSelected()}>
            確認選取並保存
          </button>
          <button
            type="button"
            disabled={busy || generating || buildingPreview}
            onClick={() => void cancelConfirmation()}
          >
            取消確認並保存
          </button>
          <button
            type="button"
            className="danger-text"
            disabled={busy || generating || buildingPreview}
            onClick={() => void deleteSelectedCues()}
          >
            刪除選取
          </button>
        </div>
      )}
      {visibleCues.map((cue, index) => {
        const movable = cue.reviewStatus !== "REJECTED";
        const scoped = visibleCues.filter(
          (item) => cueScope(item) === cueScope(cue) && item.reviewStatus !== "REJECTED",
        );
        const scopedIndex = scoped.findIndex((item) => item.id === cue.id);
        const disabled = busy || generating || buildingPreview;
        return (
          <div
            className={`subtitle-cue-row ${cue.id === activeOverlayCue?.id ? "is-active" : ""} ${overlappingIds.has(cue.id) ? "has-time-overlap" : ""}`}
            key={cue.id}
            ref={(node) => {
              if (node) cueRowRefs.current.set(cue.id, node);
              else cueRowRefs.current.delete(cue.id);
            }}
            data-cue-id={cue.id}
            onDoubleClick={() => jumpToCue(cue)}
          >
            <div
              className={`subtitle-cue-card ${selectedIds.has(cue.id) ? "is-selected" : ""} status-${cue.reviewStatus ?? "CONFIRMED"}`}
            >
              <button
                type="button"
                className="subtitle-cue-select"
                aria-label={`選取字幕 ${cue.text}`}
                aria-pressed={selectedIds.has(cue.id)}
                title="點一下選取；按住 Shift 可連續複選"
                onClick={(event) => selectCue(cue, event)}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  jumpToCue(cue);
                }}
              >
                <span>{String(index + 1).padStart(2, "0")}</span>
              </button>
              <textarea
                className="subtitle-cue-inline-editor"
                aria-label={`直接編輯第 ${index + 1} 筆字幕`}
                value={cue.text}
                disabled={disabled}
                spellCheck
                title="點入後可直接定位文字遊標並修改；按右側確認才會立即保存這筆內容。"
                onFocus={() => {
                  if (selectedId !== cue.id) selectCue(cue);
                }}
                onChange={(event) => patchCue(cue.id, "text", event.target.value)}
              />
              <em>{overlappingIds.has(cue.id) ? "時間重疊" : statusLabel(cue.reviewStatus)}</em>
              <small>
                {cueScope(cue) === "INTRO" ? "片頭" : "正片"} · {formatExactCueTime(cue.startMs)} →{" "}
                {formatExactCueTime(cue.endMs)} · 時長 {formatCueDuration(cue.startMs, cue.endMs)} ·{" "}
                <span>{cueOrigin(cue)}</span> · 每行 {cue.lineWidthChars ?? defaultSubtitleLineWidth(cue.text)} 字
                {cue.lineWidthChars === undefined ? "（自動）" : "（單筆）"} · 位置 X {cue.position?.xPercent ?? 50}%／Y{" "}
                {cue.position?.yPercent ?? subtitleStyle.verticalPositionPercent}%
              </small>
            </div>
            <div className="subtitle-cue-row-actions" role="group" aria-label={`第 ${index + 1} 筆字幕操作`}>
              <button
                type="button"
                aria-label={`跳到第 ${index + 1} 筆字幕`}
                title="明確跳到這筆字幕的開始時間"
                disabled={disabled}
                onClick={() => jumpToCue(cue)}
              >
                ▶ 跳到
              </button>
              <button
                type="button"
                className="subtitle-cue-row-confirm"
                aria-label={`確認並保存第 ${index + 1} 筆字幕`}
                disabled={disabled || overlappingIds.has(cue.id)}
                onClick={() => void setStatus(cue.id, "CONFIRMED")}
              >
                ✓ 確認
              </button>
              <button
                type="button"
                aria-label={`上移第 ${index + 1} 筆字幕`}
                title="交換到上一筆的時間位置；兩筆會改回待確認並立即保存。"
                disabled={disabled || !movable || scopedIndex <= 0}
                onClick={() => void moveCueAndSave(cue.id, -1)}
              >
                ↑ 上移
              </button>
              <button
                type="button"
                aria-label={`下移第 ${index + 1} 筆字幕`}
                title="交換到下一筆的時間位置；兩筆會改回待確認並立即保存。"
                disabled={disabled || !movable || scopedIndex >= scoped.length - 1}
                onClick={() => void moveCueAndSave(cue.id, 1)}
              >
                ↓ 下移
              </button>
              <button
                type="button"
                aria-label={`調整第 ${index + 1} 筆字幕每行字數`}
                title={`可用鍵盤上下鍵或直接輸入 ${SUBTITLE_WRAP_MANUAL_MIN}–${SUBTITLE_WRAP_MANUAL_MAX}；只改這一筆。`}
                disabled={disabled}
                onClick={() => openLineWidthEditor(cue)}
              >
                ↔ 行寬
              </button>
              <button
                type="button"
                aria-label={`調整第 ${index + 1} 筆字幕畫面位置`}
                title="用方向鍵微調 1%；Shift＋方向鍵調整 5%。"
                disabled={disabled}
                onClick={() => openPositionEditor(cue)}
              >
                ✥ 位置
              </button>
              <button
                type="button"
                className="subtitle-cue-row-delete danger-text"
                aria-label="刪除這筆字幕"
                title={`刪除字幕：${cue.text}`}
                disabled={disabled}
                onClick={() =>
                  void deleteCueIds(new Set([cue.id]), `這筆${cueScope(cue) === "INTRO" ? "片頭" : "正片"}字幕`)
                }
              >
                刪除
              </button>
            </div>
          </div>
        );
      })}
      <button className="add-cue-button" type="button" disabled={selectedTimelineDurationMs <= 0} onClick={add}>
        ＋ 在 {formatDuration(cursor)} 新增人工字幕
      </button>
    </aside>
  );
}
