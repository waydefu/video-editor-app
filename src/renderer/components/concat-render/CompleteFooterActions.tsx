import type { ConcatRenderResult } from "../../../shared/domain";
import { Upload } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

export interface CompleteFooterActionsProps {
  result: ConcatRenderResult;
  setOutputOpenError: Dispatch<SetStateAction<string | undefined>>;
  isYoutubeEligible: boolean;
  platformHandoffBusy: "YOUTUBE" | "BILIBILI" | "TIKTOK" | undefined;
  openYoutubeChromeHandoff: () => Promise<void>;
  setAutoUploadStatus: Dispatch<SetStateAction<"DISABLED" | "ARMED" | "COUNTING" | "CANCELLED" | "OPENED">>;
  setUploadCountdownSeconds: Dispatch<SetStateAction<number | undefined>>;
  setShowYoutubeUpload: Dispatch<SetStateAction<boolean>>;
  isMain: boolean;
  openPlatformHandoff: (platform: "BILIBILI" | "TIKTOK") => Promise<void>;
  onClose: () => void;
}

export function CompleteFooterActions({
  result,
  setOutputOpenError,
  isYoutubeEligible,
  platformHandoffBusy,
  openYoutubeChromeHandoff,
  setAutoUploadStatus,
  setUploadCountdownSeconds,
  setShowYoutubeUpload,
  isMain,
  openPlatformHandoff,
  onClose,
}: CompleteFooterActionsProps) {
  return (
    <div className="concat-footer-actions">
      {!result.historyWarning && (
        <>
          <button
            className="secondary-button"
            type="button"
            onClick={() => {
              setOutputOpenError(undefined);
              void window.sourceApp
                .playConcatOutput(result.jobId)
                .catch((reason: unknown) =>
                  setOutputOpenError(reason instanceof Error ? reason.message : String(reason)),
                );
            }}
          >
            ▶ 播放完成檔
          </button>
          <button
            className="secondary-button"
            type="button"
            onClick={() => void window.sourceApp.revealConcatOutput(result.jobId)}
          >
            在檔案總管中顯示
          </button>
          {isYoutubeEligible && (
            <button
              className="btn btn--secondary btn--md"
              type="button"
              disabled={Boolean(platformHandoffBusy)}
              onClick={() => void openYoutubeChromeHandoff()}
            >
              {platformHandoffBusy === "YOUTUBE" ? (
                "正在準備…"
              ) : (
                <>
                  <Upload size={16} strokeWidth={1.5} aria-hidden="true" /> 用 Chrome 拖放上傳（預設）
                </>
              )}
            </button>
          )}
          {isYoutubeEligible && (
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                setAutoUploadStatus("OPENED");
                setUploadCountdownSeconds(undefined);
                setShowYoutubeUpload(true);
              }}
            >
              上傳 YouTube 預覽
            </button>
          )}
          {isMain && (
            <button
              className="btn btn--secondary btn--md"
              type="button"
              disabled={Boolean(platformHandoffBusy)}
              onClick={() => void openPlatformHandoff("BILIBILI")}
            >
              {platformHandoffBusy === "BILIBILI" ? "開啟中…" : "前往 BiliBili 投稿"}
            </button>
          )}
          {isMain && (
            <button
              className="btn btn--secondary btn--md"
              type="button"
              disabled={Boolean(platformHandoffBusy)}
              onClick={() => void openPlatformHandoff("TIKTOK")}
            >
              {platformHandoffBusy === "TIKTOK" ? "開啟中…" : "前往 TikTok 投稿"}
            </button>
          )}
        </>
      )}
      <button className="primary-button" type="button" onClick={onClose}>
        完成
      </button>
    </div>
  );
}
