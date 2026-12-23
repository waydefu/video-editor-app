import { YoutubeAutoUploadCountdown } from "./YoutubeAutoUploadCountdown";
import { CompleteFooterActions } from "./CompleteFooterActions";
import type { ConcatRenderResult, YoutubeHandoffMode, UserPreferences } from "../../../shared/domain";
import { formatBytes, formatDuration, formatRenderClock } from "../../format";
import { RESOLUTION_LABELS, SUBTITLE_LANGUAGES } from "./constants";
import type { RenderItem } from "./render-plan";
import type { Dispatch, SetStateAction } from "react";

export interface RenderCompletePanelProps {
  result: ConcatRenderResult;
  isIntro: boolean;
  isClip: boolean;
  renderItems: RenderItem[];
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
  outputOpenError: string | undefined;
  platformHandoffNotice: string | undefined;
  setOutputOpenError: Dispatch<SetStateAction<string | undefined>>;
  platformHandoffBusy: "YOUTUBE" | "BILIBILI" | "TIKTOK" | undefined;
  openYoutubeChromeHandoff: () => Promise<void>;
  setShowYoutubeUpload: Dispatch<SetStateAction<boolean>>;
  isMain: boolean;
  openPlatformHandoff: (platform: "BILIBILI" | "TIKTOK") => Promise<void>;
  onClose: () => void;
}

export function RenderCompletePanel({
  result,
  isIntro,
  isClip,
  renderItems,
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
  outputOpenError,
  platformHandoffNotice,
  setOutputOpenError,
  platformHandoffBusy,
  openYoutubeChromeHandoff,
  setShowYoutubeUpload,
  isMain,
  openPlatformHandoff,
  onClose,
}: RenderCompletePanelProps) {
  return (
    <div className="concat-complete">
      <span className="complete-mark">✓</span>
      <div>
        <span className="eyebrow">{result.cancelled ? "轉檔已取消" : "轉檔完成"}</span>
        <h3>
          {result.cancelled
            ? "已停止輸出並完成較短的可播放 MP4"
            : isIntro
              ? "片頭預覽已完成"
              : isClip
                ? "4K 時間段已完成"
                : "串連預覽已完成"}
        </h3>
      </div>
      <p>
        {result.cancelled
          ? `已在取消位置安全寫完 MPEG-4 尾端並驗證可播放；成品較原計畫短（原計畫 ${formatDuration(result.plannedDurationMs)}）。`
          : isClip
            ? "已從最高品質來源重新編碼固定時間段，並套用已保存的局部放大；未使用代理作為輸出來源。"
            : `已依目前順序串連 ${renderItems.length} 個${isIntro ? "建議片段" : "影片／照片片段"}${result.includedIntroSegmentCount ? `，前方包含 ${result.includedIntroSegmentCount} 段已確認片頭${result.mainStartCardDurationSeconds ? `及 ${result.mainStartCardDurationSeconds} 秒正片開始提示頁` : ""}` : ""}，交接處套用 ${result.transitionSeconds} 秒疊化${result.photoShutterAppliedCount ? `，${result.photoShutterAppliedCount} 次照片出現已加入拍照音效` : ""}${result.bgmAppliedCount ? `，並在${result.bgmScopesApplied?.intro && result.bgmScopesApplied?.main ? "片頭與正片" : result.bgmScopesApplied?.intro ? "片頭" : "正片"}混入 ${result.bgmAppliedCount} 首配樂` : ""}${result.autoDubClipCount ? `，其中 ${result.autoDubClipCount} 個無聲片段已自動鋪上第一首配樂` : ""}。`}
      </p>
      {result.photoShutterMissingCount ? (
        <p className="notice warning" role="alert">
          有 {result.photoShutterMissingCount} 次照片出現沒有拍照聲，因為找不到音效檔。選好音效檔後再輸出一次就會有。
        </p>
      ) : null}
      {result.historyWarning && (
        <p className="notice error" role="alert">
          {result.historyWarning}
        </p>
      )}
      {result.subtitleBurnedLanguages?.length ? (
        <p className="inline-notice">
          已永久嵌入{" "}
          {result.subtitleBurnedLanguages
            .map((language) => SUBTITLE_LANGUAGES.find((item) => item.value === language)?.label ?? language)
            .join("＋")}{" "}
          字幕；翻譯來源：
          {result.subtitleTranslationProviders?.join("、")}。
        </p>
      ) : null}
      {result.audioProtectionApplied && (
        <p className="inline-notice">
          {result.aiVoiceApplied ? "已用本機 AI 降低人聲，並套用" : "已套用本機人聲／突發聲保護設定、"}Compressor 與{" "}
          {result.audioPeakCeilingDb ?? -1} dB Peak Ceiling；請播放完成檔人工確認保留的環境聲是否自然。
        </p>
      )}
      {result.audioProcessing && (
        <p>
          音訊：
          {result.audioProcessing.mode === "VIRTUAL_SURROUND_5_1"
            ? "Virtual Surround 5.1"
            : result.audioProcessing.mode === "ENHANCED_STEREO"
              ? "Enhanced Stereo 2.0"
              : result.audioProcessing.mode === "PRESERVE_MULTICHANNEL"
                ? "保持原始多聲道"
                : "Original Stereo 2.0"}
          {result.audioCodec ? ` · ${result.audioCodec.toUpperCase()}` : ""}
          {result.audioChannels ? ` · ${result.audioChannels} channels` : ""}
          {result.audioSampleRate ? ` · ${Math.round(result.audioSampleRate / 1000)} kHz` : ""}
          {result.audioRemuxedWithoutVideoEncode ? " · 音訊獨立處理，影像未重新編碼" : ""}
        </p>
      )}
      {result.segmentedRender && (
        <p className="inline-notice">
          已使用{result.lowMemorySegmented ? "低記憶體" : "一般模式動態保護"}分段轉檔，每組最多{" "}
          {result.segmentInputLimit ?? 6} 個輸入，共 {result.lowMemoryStageCount ?? 1} 個處理階段
          {result.resumedSegmentCount ? `，沿用 ${result.resumedSegmentCount} 個已完成片段` : ""}；成功後 checkpoint
          與暫存片段已清除。
        </p>
      )}
      <dl className="result-facts">
        {result.attemptElapsedMs !== undefined && (
          <div>
            <dt>
              {result.cancelled
                ? "本次耗時"
                : result.cumulativeElapsedMs !== result.attemptElapsedMs
                  ? "本次耗時"
                  : "總耗時"}
            </dt>
            <dd>{formatRenderClock(result.attemptElapsedMs)}</dd>
          </div>
        )}
        {result.cumulativeElapsedMs !== undefined && result.cumulativeElapsedMs !== result.attemptElapsedMs && (
          <div>
            <dt>累積總耗時</dt>
            <dd>{formatRenderClock(result.cumulativeElapsedMs)}</dd>
          </div>
        )}
        <div>
          <dt>解析度</dt>
          <dd>{RESOLUTION_LABELS[result.resolution]}</dd>
        </div>
        <div>
          <dt>影片格式</dt>
          <dd>
            {result.videoCodec === "H265_QSV"
              ? "H.265／HEVC（Intel QSV GPU）"
              : result.videoCodec === "H264_QSV"
                ? "H.264／AVC（Intel QSV GPU）"
                : result.videoCodec === "H265"
                  ? "H.265／HEVC（CPU 備援）"
                  : "H.264／AVC（CPU 相容備援）"}
          </dd>
        </div>
        <div>
          <dt>浮水印</dt>
          <dd>{result.watermarkApplied ? "已套用" : "本次未套用"}</dd>
        </div>
        <div>
          <dt>{result.cancelled ? "完成片長" : "預估片長"}</dt>
          <dd>{formatDuration(result.expectedDurationMs)}</dd>
        </div>
        <div>
          <dt>檔案大小</dt>
          <dd>{formatBytes(result.sizeBytes)}</dd>
        </div>
      </dl>
      <div className="output-path-box">
        <span>輸出位置</span>
        <strong title={result.outputPath}>{result.outputPath}</strong>
      </div>
      <YoutubeAutoUploadCountdown
        isYoutubeEligible={isYoutubeEligible}
        autoUploadStatus={autoUploadStatus}
        uploadCountdownSeconds={uploadCountdownSeconds}
        youtubeFullAutoUploadEnabled={youtubeFullAutoUploadEnabled}
        youtubeHandoffMode={youtubeHandoffMode}
        setAutoUploadEnabled={setAutoUploadEnabled}
        setYoutubeFullAutoUploadEnabled={setYoutubeFullAutoUploadEnabled}
        setAutoUploadStatus={setAutoUploadStatus}
        setUploadCountdownSeconds={setUploadCountdownSeconds}
        rememberRenderDefaults={rememberRenderDefaults}
      />
      {isYoutubeEligible && autoUploadStatus === "CANCELLED" && (
        <p className="inline-notice" role="status">
          已取消 60 秒自動上傳準備；本機 MP4 完整保留，仍可按下方按鈕手動上傳。
        </p>
      )}
      {outputOpenError && (
        <div className="notice error concat-error" role="alert">
          {outputOpenError}
        </div>
      )}
      {platformHandoffNotice && (
        <>
          <div className="notice success concat-error" role="status">
            {platformHandoffNotice}
          </div>
          <small>仍需您在平台上確認後發布。</small>
        </>
      )}
      <CompleteFooterActions
        result={result}
        setOutputOpenError={setOutputOpenError}
        isYoutubeEligible={isYoutubeEligible}
        platformHandoffBusy={platformHandoffBusy}
        openYoutubeChromeHandoff={openYoutubeChromeHandoff}
        setAutoUploadStatus={setAutoUploadStatus}
        setUploadCountdownSeconds={setUploadCountdownSeconds}
        setShowYoutubeUpload={setShowYoutubeUpload}
        isMain={isMain}
        openPlatformHandoff={openPlatformHandoff}
        onClose={onClose}
      />
      <small className="preview-only-warning">
        這是{isIntro ? "片頭" : isClip ? "來源時間段" : "串連"}
        預覽，不是正式輸出 Master，也不會作為後續正式輸出的來源。
      </small>
    </div>
  );
}
