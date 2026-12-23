import type { YoutubeHandoffMode, UserPreferences } from "../../../shared/domain";
import type { Dispatch, SetStateAction } from "react";

export interface YoutubeUploadSettingProps {
  isMain: boolean;
  isIntro: boolean;
  youtubeHandoffMode: YoutubeHandoffMode;
  rendering: boolean;
  youtubeFullAutoUploadEnabled: boolean;
  setYoutubeHandoffMode: Dispatch<SetStateAction<YoutubeHandoffMode>>;
  rememberRenderDefaults: (update: Partial<UserPreferences["renderDefaults"]>) => void;
  setYoutubeFullAutoUploadEnabled: Dispatch<SetStateAction<boolean>>;
  setAutoUploadEnabled: Dispatch<SetStateAction<boolean>>;
  setAutoUploadStatus: Dispatch<SetStateAction<"DISABLED" | "ARMED" | "COUNTING" | "CANCELLED" | "OPENED">>;
}

export function YoutubeUploadSetting({
  isMain,
  isIntro,
  youtubeHandoffMode,
  rendering,
  youtubeFullAutoUploadEnabled,
  setYoutubeHandoffMode,
  rememberRenderDefaults,
  setYoutubeFullAutoUploadEnabled,
  setAutoUploadEnabled,
  setAutoUploadStatus,
}: YoutubeUploadSettingProps) {
  return (
    <section className="setting-block">
      <div>
        <span className="setting-step">{isMain ? "13" : "12"}</span>
        <div>
          <h3>{isIntro ? "片頭 YouTube 測試上傳" : "YouTube 上傳"}</h3>
          <p>
            {isIntro
              ? "這次只輸出片頭；完成後可打開 Chrome 上傳頁與檔案總管，或使用 YouTube 官方 API 作不公開測試。"
              : "可選人工 Chrome 拖放或官方 API；全自動模式預設使用官方 API、不公開上傳。"}
          </p>
        </div>
      </div>
      <div className="post-render-options">
        <div className="upload-method-options" role="radiogroup" aria-label="YouTube 上傳方式">
          <label>
            <input
              type="radio"
              name="youtube-handoff"
              checked={youtubeHandoffMode === "CHROME_DRAG_DROP"}
              disabled={rendering || youtubeFullAutoUploadEnabled}
              onChange={() => {
                setYoutubeHandoffMode("CHROME_DRAG_DROP");
                rememberRenderDefaults({
                  youtubeHandoffMode: "CHROME_DRAG_DROP",
                });
              }}
            />
            <span>
              <strong>Chrome＋檔案總管拖放（預設）</strong>
              <small>
                {youtubeFullAutoUploadEnabled
                  ? "全自動上傳啟用時固定使用官方 API；取消全自動後才可改用拖放。"
                  : "App 打開 YouTube Studio 並選取最新 MP4；您用滑鼠拖入上傳區。"}
              </small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="youtube-handoff"
              checked={youtubeHandoffMode === "OFFICIAL_API"}
              disabled={rendering}
              onChange={() => {
                setYoutubeHandoffMode("OFFICIAL_API");
                rememberRenderDefaults({
                  youtubeHandoffMode: "OFFICIAL_API",
                });
              }}
            />
            <span>
              <strong>YouTube 官方 API</strong>
              <small>沿用現有的頻道連線、標題、縮圖與說明確認流程。</small>
            </span>
          </label>
        </div>
        <label className="youtube-full-auto-toggle">
          <input
            aria-label="YouTube 全自動上傳"
            type="checkbox"
            checked={youtubeFullAutoUploadEnabled}
            disabled={rendering}
            onChange={(event) => {
              const enabled = event.target.checked;
              setYoutubeFullAutoUploadEnabled(enabled);
              setAutoUploadEnabled(enabled);
              setAutoUploadStatus(enabled ? "ARMED" : "DISABLED");
              if (enabled) setYoutubeHandoffMode("OFFICIAL_API");
              rememberRenderDefaults({
                autoUpload: enabled,
                youtubeFullAutoUpload: enabled,
                ...(enabled ? { youtubeHandoffMode: "OFFICIAL_API" as const } : {}),
              });
            }}
          />
          <span>
            <strong>YouTube 全自動上傳（預設勾選）</strong>
            <small>完成後倒數 60 秒，使用已連線的 YouTube 官方 API 自動送出；預設維持不公開。</small>
          </span>
        </label>
        {youtubeFullAutoUploadEnabled && (
          <fieldset className="youtube-auto-review-options" disabled>
            <legend>全自動上傳會一併套用</legend>
            <label>
              <input type="checkbox" checked readOnly />
              <span>
                <strong>觀眾設定：不是兒童內容</strong>
              </span>
            </label>
            <label>
              <input type="checkbox" checked readOnly />
              <span>
                <strong>我已播放檢查影片，並確認縮圖、標題、說明、章節、頻道、觀眾及可見度。</strong>
              </span>
            </label>
            <label>
              <input type="checkbox" checked readOnly />
              <span>
                <strong>我已檢查上傳設定；倒數後自動按下「確認內容並開始上傳」</strong>
              </span>
            </label>
          </fieldset>
        )}
      </div>
    </section>
  );
}
