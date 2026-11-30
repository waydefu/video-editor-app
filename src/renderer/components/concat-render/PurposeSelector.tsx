import type { IntroSuggestion } from "../../../shared/domain";

export interface PurposeSelectorProps {
  isMain: boolean;
  rendering: boolean;
  onPurposeChange: (purpose: "CONCAT" | "INTRO") => void;
  isIntro: boolean;
  introClips: IntroSuggestion[] | undefined;
}

export function PurposeSelector({ isMain, rendering, onPurposeChange, isIntro, introClips }: PurposeSelectorProps) {
  return (
    <fieldset className="preview-purpose-selector">
      <legend>這次要輸出哪一段？</legend>
      <label className={isMain ? "is-selected" : ""}>
        <input
          type="radio"
          name="preview-purpose"
          checked={isMain}
          disabled={rendering}
          onChange={() => onPurposeChange("CONCAT")}
        />
        <span>
          <strong>正片預覽</strong>
          <small>依目前正片順序輸出；可選擇在前方串接片頭。</small>
        </span>
      </label>
      <label className={isIntro ? "is-selected" : !introClips?.length ? "is-disabled" : ""}>
        <input
          type="radio"
          name="preview-purpose"
          checked={isIntro}
          disabled={rendering || !introClips?.length}
          onChange={() => onPurposeChange("INTRO")}
        />
        <span>
          <strong>僅片頭預覽</strong>
          <small>
            {introClips?.length
              ? `只輸出目前 ${introClips.length} 個片頭片段，完成後可上傳 YouTube 測試。`
              : "目前尚無片頭片段，請先到片頭頁建立。"}
          </small>
        </span>
      </label>
    </fieldset>
  );
}
