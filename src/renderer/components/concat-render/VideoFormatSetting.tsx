import type { RenderHardwareCapabilities, RenderVideoCodec, UserPreferences } from "../../../shared/domain";
import type { Dispatch, SetStateAction } from "react";

export interface VideoFormatSettingProps {
  isClip: boolean;
  isMain: boolean;
  hardwareCapabilities: RenderHardwareCapabilities | undefined;
  videoCodec: RenderVideoCodec;
  rendering: boolean;
  setVideoCodec: Dispatch<SetStateAction<RenderVideoCodec>>;
  rememberRenderDefaults: (update: Partial<UserPreferences["renderDefaults"]>) => void;
  setHighSpeedMode: Dispatch<SetStateAction<boolean>>;
}

export function VideoFormatSetting({
  isClip,
  isMain,
  hardwareCapabilities,
  videoCodec,
  rendering,
  setVideoCodec,
  rememberRenderDefaults,
  setHighSpeedMode,
}: VideoFormatSettingProps) {
  return (
    <section className="setting-block">
      <div>
        <span className="setting-step">{isClip ? "02" : isMain ? "05" : "04"}</span>
        <div>
          <h3>影片格式</h3>
          <p>
            H.264 是高速與相容性建議。硬體選項必須通過真正 FFmpeg 啟動測試；H.265 若只能用 CPU，會明確標示顯著較慢，
            不會在背景靜默切換。
          </p>
        </div>
      </div>
      {hardwareCapabilities && (
        <div className="notice info" role="status">
          <strong>本機建議：{hardwareCapabilities.recommendedVideoCodec}</strong>
          <span>{hardwareCapabilities.recommendationReason}</span>
        </div>
      )}
      <div className="option-grid codec-options" aria-label="影片格式">
        <button
          type="button"
          className={videoCodec === "H264_NVENC" ? "is-selected" : ""}
          disabled={
            rendering ||
            hardwareCapabilities?.encoders.find((item) => item.videoCodec === "H264_NVENC")?.available === false
          }
          aria-pressed={videoCodec === "H264_NVENC"}
          onClick={() => {
            setVideoCodec("H264_NVENC");
            rememberRenderDefaults({ videoCodec: "H264_NVENC" });
          }}
        >
          <strong>H.264／AVC · NVIDIA NVENC</strong>
          <span>
            {hardwareCapabilities?.encoders.find((item) => item.videoCodec === "H264_NVENC")?.available === false
              ? "不可用：實際 FFmpeg 啟動測試失敗"
              : "高速優先（通過實測時）"}
          </span>
        </button>
        <button
          type="button"
          className={videoCodec === "H264_QSV" ? "is-selected" : ""}
          disabled={
            rendering ||
            hardwareCapabilities?.encoders.find((item) => item.videoCodec === "H264_QSV")?.available === false
          }
          aria-pressed={videoCodec === "H264_QSV"}
          onClick={() => {
            setVideoCodec("H264_QSV");
            rememberRenderDefaults({ videoCodec: "H264_QSV" });
          }}
        >
          <strong>H.264／AVC · GPU</strong>
          <span>Intel QSV · 本機實測建議</span>
        </button>
        <button
          type="button"
          className={videoCodec === "H265_NVENC" ? "is-selected" : ""}
          disabled={
            rendering ||
            hardwareCapabilities?.encoders.find((item) => item.videoCodec === "H265_NVENC")?.available === false
          }
          aria-pressed={videoCodec === "H265_NVENC"}
          onClick={() => {
            setVideoCodec("H265_NVENC");
            rememberRenderDefaults({ videoCodec: "H265_NVENC" });
          }}
        >
          <strong>H.265／HEVC · NVIDIA NVENC</strong>
          <span>
            {hardwareCapabilities?.encoders.find((item) => item.videoCodec === "H265_NVENC")?.available === false
              ? "不可用：實際 FFmpeg 啟動測試失敗"
              : "較小檔案（通過實測時）"}
          </span>
        </button>
        <button
          type="button"
          className={videoCodec === "H265_QSV" ? "is-selected" : ""}
          disabled={
            rendering ||
            hardwareCapabilities?.encoders.find((item) => item.videoCodec === "H265_QSV")?.available === false
          }
          aria-pressed={videoCodec === "H265_QSV"}
          onClick={() => {
            setVideoCodec("H265_QSV");
            rememberRenderDefaults({ videoCodec: "H265_QSV" });
          }}
        >
          <strong>H.265／HEVC · Intel QSV</strong>
          <span>較小檔案，通常比 H.264 慢</span>
        </button>
        <button
          type="button"
          className={videoCodec === "H264" ? "is-selected" : ""}
          disabled={rendering}
          aria-pressed={videoCodec === "H264"}
          onClick={() => {
            setVideoCodec("H264");
            setHighSpeedMode(false);
            rememberRenderDefaults({ videoCodec: "H264", highSpeedMode: false });
          }}
        >
          <strong>H.264／AVC · CPU</strong>
          <span>最廣相容性備援</span>
        </button>
        <button
          type="button"
          className={videoCodec === "H265" ? "is-selected" : ""}
          disabled={rendering}
          aria-pressed={videoCodec === "H265"}
          onClick={() => {
            setVideoCodec("H265");
            setHighSpeedMode(false);
            rememberRenderDefaults({ videoCodec: "H265", highSpeedMode: false });
          }}
        >
          <strong>H.265／HEVC · CPU Software Encoding</strong>
          <span>硬體 H.265 不可用時的明確備援；預估速度顯著較慢</span>
        </button>
      </div>
      {hardwareCapabilities?.encoders.some(
        (item) => item.backend !== "CPU_SOFTWARE" && !item.available && item.failureReason,
      ) && (
        <div className="notice warning" role="status">
          <strong>硬體編碼實測狀態</strong>
          {hardwareCapabilities.encoders
            .filter((item) => item.backend !== "CPU_SOFTWARE" && !item.available)
            .map((item) => (
              <span key={item.videoCodec}>
                {item.ffmpegEncoder}：{item.failureReason ?? "無法啟動"}
              </span>
            ))}
        </div>
      )}
    </section>
  );
}
