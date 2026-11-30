import { formatDuration } from "../../format";
import type { SubtitleVisualPreflight } from "../../../shared/domain";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Pre-flight confirmation shown before a visual analysis starts. */
export function VisualPreflightPanel({
  setVisualPreflight,
  startVisualAnalysis,
  visualIntervalSeconds,
  visualPreflight,
}: Omit<
  Pick<SubtitleStudioModel, "setVisualPreflight" | "startVisualAnalysis" | "visualIntervalSeconds" | "visualPreflight">,
  "visualPreflight"
> & { visualPreflight: NonNullable<SubtitleStudioModel["visualPreflight"]> }) {
  return (
    <section className="subtitle-visual-job" aria-label="字幕分析確認">
      <h3>開始前確認</h3>
      <p>{visualPreflight.videoPath}</p>
      <p>
        影片 {formatDuration(visualPreflight.videoDurationMs)}｜專案 {formatDuration(visualPreflight.projectDurationMs)}
        ｜差 {(visualPreflight.differenceMs / 1000).toFixed(3)} 秒｜容差{" "}
        {(visualPreflight.toleranceMs / 1000).toFixed(1)} 秒
      </p>
      <p>{visualPreflight.warning ?? "專案輸出與時間線相容，可使用片段脈絡。"}</p>
      <label>
        分析模式{" "}
        <select
          aria-label="字幕分析模式"
          value={visualPreflight.recommendedMode}
          onChange={(event) =>
            setVisualPreflight({
              ...visualPreflight,
              recommendedMode: event.target.value as SubtitleVisualPreflight["recommendedMode"],
            })
          }
        >
          <option value="VIDEO_FIRST">影片時間軸：獨立草稿，不修改專案</option>
          {visualPreflight.recommendedMode === "PROJECT_AWARE" && (
            <option value="PROJECT_AWARE">專案時間軸：更新待確認草稿</option>
          )}
        </select>
      </label>
      <p>
        每 {visualIntervalSeconds} 秒｜預估 {visualPreflight.rawFrameEstimate} 張（去重前）｜
        {visualPreflight.provider}｜模型 {visualPreflight.modelId ?? "開始時解析"}
      </p>
      <p>
        既有 SRT {visualPreflight.existingSrtCount} 筆｜專案字幕 {visualPreflight.projectSubtitleCount}{" "}
        筆｜僅建立草稿；正式 SRT 不覆寫
      </p>
      <button type="button" onClick={() => void startVisualAnalysis(true)}>
        確認並開始分析
      </button>
      <button type="button" onClick={() => setVisualPreflight(undefined)}>
        取消
      </button>
    </section>
  );
}
