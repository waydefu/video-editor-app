import type { YoutubeHandoffMode, UserPreferences } from "../../../shared/domain";
import type { Dispatch, SetStateAction } from "react";

export interface YoutubeAutoUploadCountdownProps {
  isYoutubeEligible: boolean;
  autoUploadStatus: "DISABLED" | "ARMED" | "COUNTING" | "CANCELLED" | "OPENED";
  uploadCountdownSeconds: number | undefined;
  youtubeFullAutoUploadEnabled: boolean;
  youtubeHandoffMode: YoutubeHandoffMode;
  setAutoUploadEnabled: Dispatch<SetStateAction<boolean>>;
  setYoutubeFullAutoUploadEnabled: Dispatch<SetStateAction<boolean>>;
  setAutoUploadStatus: Dispatch<SetStateAction<"DISABLED" | "ARMED" | "COUNTING" | "CANCELLED" | "OPENED">>;
  setUploadCountdownSeconds: Dispatch<SetStateAction<number | undefined>>;
  rememberRenderDefaults: (update: Partial<UserPreferences["renderDefaults"]>) => void;
}

export function YoutubeAutoUploadCountdown({
  isYoutubeEligible,
  autoUploadStatus,
  uploadCountdownSeconds,
  youtubeFullAutoUploadEnabled,
  youtubeHandoffMode,
  setAutoUploadEnabled,
  setYoutubeFullAutoUploadEnabled,
  setAutoUploadStatus,
  setUploadCountdownSeconds,
  rememberRenderDefaults,
}: YoutubeAutoUploadCountdownProps) {
  return (
    <>
      {isYoutubeEligible && autoUploadStatus === "COUNTING" && (
        <section className="upload-countdown" aria-live="polite">
          <div>
            <span className="eyebrow">可上傳</span>
            <strong>
              {uploadCountdownSeconds} 秒後
              {youtubeFullAutoUploadEnabled ? "開始 YouTube 全自動上傳" : "開啟 YouTube 上傳確認"}
              {!youtubeFullAutoUploadEnabled &&
                (youtubeHandoffMode === "CHROME_DRAG_DROP" ? "（Chrome 拖放交接）" : "（YouTube API 交接）")}
            </strong>
            <p>
              {youtubeFullAutoUploadEnabled
                ? "會使用已連線且核對相符的 YouTube 官方 API，上傳為目前選定的可見度；頻道或發布資料未通過驗證時會停止。"
                : youtubeHandoffMode === "CHROME_DRAG_DROP"
                  ? "會打開 YouTube Studio 上傳頁並在檔案總管選取最新 MP4；最後拖放與發布仍由您確認。"
                  : "預設不公開，只開啟 App 內最後確認頁，不會跳過頻道、標題與觀眾設定。"}
            </p>
          </div>
          <label>
            <input
              type="checkbox"
              checked
              onChange={() => {
                setAutoUploadEnabled(false);
                setYoutubeFullAutoUploadEnabled(false);
                setAutoUploadStatus("CANCELLED");
                setUploadCountdownSeconds(undefined);
                rememberRenderDefaults({ autoUpload: false, youtubeFullAutoUpload: false });
              }}
            />
            輸出後{youtubeFullAutoUploadEnabled ? "全自動上傳" : "自動準備上傳"}
          </label>
          <button
            className="cancel-button"
            type="button"
            onClick={() => {
              setAutoUploadEnabled(false);
              setYoutubeFullAutoUploadEnabled(false);
              setAutoUploadStatus("CANCELLED");
              setUploadCountdownSeconds(undefined);
              rememberRenderDefaults({ autoUpload: false, youtubeFullAutoUpload: false });
            }}
          >
            取消自動上傳
          </button>
        </section>
      )}
    </>
  );
}
