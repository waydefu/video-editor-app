import type { IntroStudioModel } from "./useIntroStudioModel";

/** Story direction text and base material. */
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
  return (
    <section className="intro-generation-brief" aria-label="片頭文字與基底素材">
      <h3>片頭文字指示／基底素材</h3>
      <p>
        描述希望片頭呈現的人物、事件、故事與節奏；選基底影片後，重新分析只從該檔案挑 AI
        候選。這是依真實來源剪輯，不會憑空生成未拍攝畫面。
      </p>
      <textarea
        aria-label="片頭 AI 文字指示"
        placeholder="例如：先呈現主角抵達森林、觀察棲地，再預告環境養護故事；避免只挑漂亮空景。"
        value={introPrompt}
        onChange={(event) => setIntroPrompt(event.target.value)}
      />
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
      <button type="button" disabled={busy} onClick={() => void saveIntroDirection()}>
        保存文字與基底設定
      </button>
    </section>
  );
}
