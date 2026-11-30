import { IconDownload, IconInfo, IconSave } from "../../ui/icons";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Save, AI draft, promote and export actions. */
export function StudioFooter({
  buildingPreview,
  busy,
  counts,
  exportFile,
  exporting,
  generating,
  localDirty,
  promoteSavedAiDraft,
  save,
  saveAiDraftFile,
  savedDraftToken,
  selectedScopes,
}: Pick<
  SubtitleStudioModel,
  | "buildingPreview"
  | "busy"
  | "counts"
  | "exportFile"
  | "exporting"
  | "generating"
  | "localDirty"
  | "promoteSavedAiDraft"
  | "save"
  | "saveAiDraftFile"
  | "savedDraftToken"
  | "selectedScopes"
>) {
  return (
    <div className="subtitle-footer">
      <p className="subtitle-footer__note">
        <IconInfo />
        確認、取消確認、移動與刪除都會立即保存；來源保持唯讀。
      </p>
      <div>
        {selectedScopes.length !== 1 && (
          <small role="status">SRT 只有單一時間軸；請只選片頭或正片，分別匯入／匯出字幕。</small>
        )}
        {exporting && (
          <button
            className="btn btn--danger btn--md"
            type="button"
            onClick={() => void window.sourceApp.cancelSubtitleExport()}
          >
            取消匯出
          </button>
        )}
        <button
          className="btn btn--secondary btn--md"
          type="button"
          disabled={busy || generating || buildingPreview || !localDirty}
          onClick={() => void save()}
        >
          保存未確認修改
        </button>
        <button
          className="btn btn--secondary btn--md"
          type="button"
          disabled={
            busy ||
            generating ||
            buildingPreview ||
            selectedScopes.length !== 1 ||
            !counts.draft ||
            !window.sourceApp.saveSubtitleAiDraft
          }
          onClick={() => void saveAiDraftFile()}
        >
          <IconSave />
          保存 {counts.draft} 筆 .ai-draft.srt
        </button>
        {savedDraftToken && (
          <button
            className="btn btn--secondary btn--md"
            type="button"
            disabled={busy || generating || buildingPreview}
            onClick={() => void promoteSavedAiDraft()}
          >
            升級已確認草稿為正式 SRT
          </button>
        )}
        <button
          className="btn btn--secondary btn--md"
          type="button"
          disabled={busy || generating || buildingPreview || selectedScopes.length !== 1 || !counts.confirmed}
          onClick={() => void exportFile()}
        >
          <IconDownload />
          匯出 {counts.confirmed} 筆已確認 SRT
        </button>
      </div>
    </div>
  );
}
