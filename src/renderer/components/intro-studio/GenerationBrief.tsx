import { IconChevronRight, IconSparkles } from "../../ui/icons";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Story direction text and base material: collapsed by default so the segment list stays on top. */
export function GenerationBrief({
  baseAssetId,
  busy,
  introPrompt,
  saveIntroDirection,
  setBaseAssetId,
  setIntroPrompt,
  videos,
}: Pick<
  IntroStudioModel,
  "baseAssetId" | "busy" | "introPrompt" | "saveIntroDirection" | "setBaseAssetId" | "setIntroPrompt" | "videos"
>) {
  const baseName = videos.find((video) => video.id === baseAssetId)?.fileName;
  return (
    <details className="intro-brief" aria-label="片頭文字與基底素材">
      <summary>
        <IconChevronRight className="intro-brief__chevron" />
        <IconSparkles size={16} />
        <strong>片頭文字指示／基底素材</strong>
        <small>
          {baseName ?? "全部正片影片"} · {introPrompt.trim() || "尚未設定文字指示"}
        </small>
      </summary>
      <div className="intro-brief__body">
        <p className="ws-note">
          描述希望片頭呈現的人物、事件、故事與節奏；選基底影片後，重新分析只從該檔案挑 AI
          候選。這是依真實來源剪輯，不會憑空生成未拍攝畫面。
        </p>
        <textarea
          aria-label="片頭 AI 文字指示"
          placeholder="例如：先呈現主角抵達森林、觀察棲地，再預告環境養護故事；避免只挑漂亮空景。"
          value={introPrompt}
          onChange={(event) => setIntroPrompt(event.target.value)}
        />
        <div className="intro-brief__row">
          <select
            aria-label="片頭優先基底素材"
            value={baseAssetId}
            onChange={(event) => setBaseAssetId(event.target.value)}
          >
            <option value="">全部正片影片（依故事比對）</option>
            {videos.map((video) => (
              <option key={video.id} value={video.id}>
                {video.fileName}
              </option>
            ))}
          </select>
          <button
            className="btn btn--secondary btn--md"
            type="button"
            disabled={busy}
            onClick={() => void saveIntroDirection()}
          >
            保存文字與基底設定
          </button>
        </div>
      </div>
    </details>
  );
}
