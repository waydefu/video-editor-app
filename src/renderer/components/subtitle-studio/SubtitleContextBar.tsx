import { IconFilm } from "../../ui/icons";
import { formatDuration } from "../../format";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** One line under the page title: which video is analysed and which timeline (片頭／正片) is shown. */
export function SubtitleContextBar({
  analysisVideo,
  chooseAnalysisVideo,
  generating,
  busy,
  project,
  scope,
  timelineDurationMs,
  updateScope,
}: Pick<
  SubtitleStudioModel,
  | "analysisVideo"
  | "chooseAnalysisVideo"
  | "generating"
  | "busy"
  | "project"
  | "scope"
  | "timelineDurationMs"
  | "updateScope"
>) {
  const details = analysisVideo?.outputPath
    ? [
        analysisVideo.outputPath,
        `${analysisVideo.sizeBytes ? `${(analysisVideo.sizeBytes / 1024 ** 3).toFixed(2)} GiB` : "大小未知"} · 建立 ${
          analysisVideo.createdAt ?? "未知"
        } · 修改 ${analysisVideo.modifiedAt ?? "未知"}`,
      ].join("\n")
    : undefined;
  return (
    <div className="subtitle-context-bar">
      <div className="subtitle-analysis-video" aria-label="AI 字幕分析影片" title={details}>
        <IconFilm />
        <strong className="subtitle-analysis-video__name" title={analysisVideo?.fileName}>
          {analysisVideo?.fileName ?? "尚未找到可用的成功成品"}
        </strong>
        {analysisVideo?.durationMs ? (
          <small className="subtitle-analysis-video__meta">
            {formatDuration(analysisVideo.durationMs)} · {analysisVideo.width}×{analysisVideo.height} ·{" "}
            {analysisVideo.frameRate ?? "FPS ?"} · {analysisVideo.videoCodec ?? "codec ?"}
          </small>
        ) : null}
        <button
          className="btn btn--secondary btn--sm"
          type="button"
          aria-label="選擇影片／重新分析"
          title="選擇影片／重新分析"
          disabled={generating || busy}
          onClick={() => void chooseAnalysisVideo()}
        >
          更換
        </button>
      </div>
      <fieldset className="subtitle-scope">
        <legend>範圍</legend>
        <label>
          <input
            aria-label="片頭字幕"
            type="checkbox"
            checked={scope.intro}
            disabled={!project.introSegments.length}
            onChange={(event) => updateScope("intro", event.target.checked)}
          />
          片頭
        </label>
        <label>
          <input
            aria-label="正片字幕"
            type="checkbox"
            checked={scope.main}
            disabled={timelineDurationMs <= 0}
            onChange={(event) => updateScope("main", event.target.checked)}
          />
          正片
        </label>
      </fieldset>
    </div>
  );
}
