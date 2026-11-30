import { resolveSubtitleCuePosition } from "../../../shared/subtitle-text";
import { SafeDefaultButton } from "../SafeDefaultButton";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Per-cue position nudge dialog. */
export function PositionDialog({
  buildingPreview,
  busy,
  cues,
  generating,
  handlePositionKeyDown,
  nudgePositionAndSave,
  positionCueId,
  positionNudgeRef,
  resetPositionAndSave,
  setPositionCueId,
  subtitleStyle,
  visibleCues,
}: Pick<
  SubtitleStudioModel,
  | "buildingPreview"
  | "busy"
  | "cues"
  | "generating"
  | "handlePositionKeyDown"
  | "nudgePositionAndSave"
  | "positionCueId"
  | "positionNudgeRef"
  | "resetPositionAndSave"
  | "setPositionCueId"
  | "subtitleStyle"
  | "visibleCues"
>) {
  const cue = cues.find((item) => item.id === positionCueId);
  if (!cue) return null;
  const position = resolveSubtitleCuePosition(cue.position, subtitleStyle.verticalPositionPercent, 100, 100);
  const positionButton = (label: string, direction: "UP" | "DOWN" | "LEFT" | "RIGHT", symbol: string) => (
    <button
      type="button"
      aria-label={`${label}第 ${visibleCues.findIndex((item) => item.id === cue.id) + 1} 筆字幕`}
      disabled={busy || generating || buildingPreview}
      onClick={(event) => void nudgePositionAndSave(cue.id, direction, event.shiftKey)}
    >
      {symbol} {label}
    </button>
  );
  return (
    <div
      ref={positionNudgeRef}
      className="inline-close-guard subtitle-position-dialog"
      role="dialog"
      aria-label="調整單筆字幕畫面位置"
      aria-describedby="subtitle-position-help"
      tabIndex={0}
      onKeyDown={(event) => handlePositionKeyDown(event, cue.id)}
    >
      <strong>調整這一筆字幕的位置</strong>
      <p id="subtitle-position-help">方向鍵微調 1%；Shift＋方向鍵移動 5%。每次調整都會立即保存。</p>
      <output aria-live="polite">
        X {position.xPercent}%　Y {position.yPercent}%
      </output>
      <div className="subtitle-position-pad" role="group" aria-label="字幕位置方向控制">
        <span />
        {positionButton("上移", "UP", "↑")}
        <span />
        {positionButton("左移", "LEFT", "←")}
        {positionButton("下移", "DOWN", "↓")}
        {positionButton("右移", "RIGHT", "→")}
      </div>
      <button
        className="secondary-button"
        disabled={busy || generating || buildingPreview}
        onClick={() => void resetPositionAndSave(cue.id)}
      >
        恢復中央／全域高低位置
      </button>
      <SafeDefaultButton
        className="secondary-button"
        disabled={busy || generating || buildingPreview}
        onClick={() => setPositionCueId(undefined)}
      >
        完成
      </SafeDefaultButton>
    </div>
  );
}
