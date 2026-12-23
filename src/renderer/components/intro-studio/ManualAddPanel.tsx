import { IconFolderOpen, IconPlus } from "../../ui/icons";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Manual add of existing assets or files from other folders: one dashed row under the list. */
export function ManualAddPanel({
  addExistingAsset,
  assets,
  busy,
  chooseIntroFiles,
  importing,
  manualAddResult,
  manualAssetId,
  setManualAssetId,
}: Pick<
  IntroStudioModel,
  | "addExistingAsset"
  | "assets"
  | "busy"
  | "chooseIntroFiles"
  | "importing"
  | "manualAddResult"
  | "manualAssetId"
  | "setManualAssetId"
>) {
  return (
    <section
      className="intro-manual-add"
      aria-label="手動加入片頭素材"
      title="可重複使用同一來源的不同片段；來源保持唯讀。"
    >
      <h2>
        <IconPlus /> 加入片段
      </h2>
      <select
        aria-label="專案既有片頭素材"
        value={manualAssetId}
        onChange={(event) => setManualAssetId(event.target.value)}
      >
        <option value="">選擇專案素材</option>
        {assets.map((asset) => (
          <option key={asset.id} value={asset.id}>
            {asset.kind === "IMAGE" ? "照片" : "影片"} · {asset.fileName}
          </option>
        ))}
      </select>
      <button
        className="btn btn--secondary btn--md"
        type="button"
        disabled={!manualAssetId || busy}
        onClick={() => void addExistingAsset()}
      >
        加入既有素材
      </button>
      <button className="btn btn--quiet btn--md" type="button" disabled={busy} onClick={() => void chooseIntroFiles()}>
        <IconFolderOpen /> {importing ? "正在加入…" : "從其他資料夾選擇影片／照片…"}
      </button>
      {manualAddResult && (
        <p className={`is-${manualAddResult.tone}`} role={manualAddResult.tone === "error" ? "alert" : "status"}>
          {manualAddResult.text}
        </p>
      )}
    </section>
  );
}
