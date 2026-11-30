import { IconSettings, IconSparkles } from "../../ui/icons";
import { VisualAnalysisPanel } from "./VisualAnalysisPanel";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

type VisualProps = Parameters<typeof VisualAnalysisPanel>[0];
type DraftProps = Pick<
  SubtitleStudioModel,
  | "aiRegenerationMode"
  | "buildingPreview"
  | "busy"
  | "canGenerate"
  | "generate"
  | "generating"
  | "includeSpeechTranscription"
  | "setAiRegenerationMode"
  | "setIncludeSpeechTranscription"
  | "setTargetCueCount"
  | "targetCueCount"
>;

/** Content of the right-hand AI / 畫面分析 drawer (closed by default; mounted only while open). */
export function AiDrawer({
  onOpenAiSettings,
  ...props
}: DraftProps & VisualProps & Pick<SubtitleStudioModel, "onOpenAiSettings">) {
  const {
    aiRegenerationMode,
    buildingPreview,
    busy,
    canGenerate,
    generate,
    generating,
    includeSpeechTranscription,
    setAiRegenerationMode,
    setIncludeSpeechTranscription,
    setTargetCueCount,
    targetCueCount,
  } = props;
  return (
    <div className="subtitle-ai-drawer">
      <section className="subtitle-ai-draft" aria-label="AI 字幕草稿設定">
        <h2>產生字幕草稿</h2>
        <div className="subtitle-ai-draft__fields">
          <label className="ai-cue-count">
            目標字幕數
            <input
              aria-label="AI 目標字幕數"
              type="number"
              min="1"
              max="300"
              value={targetCueCount}
              disabled={generating || busy}
              onChange={(event) =>
                setTargetCueCount(Math.max(1, Math.min(300, Math.round(Number(event.target.value) || 1))))
              }
            />
          </label>
          <label className="ai-mode-select">
            AI 重跑方式
            <select
              aria-label="AI 字幕重跑方式"
              value={aiRegenerationMode}
              disabled={generating || busy}
              onChange={(event) => setAiRegenerationMode(event.target.value as typeof aiRegenerationMode)}
            >
              <option value="FILL_BLANKS">填補空白（保留現有 AI）</option>
              <option value="PRESERVE_USER_EDITED">保留人工修改（重建未修改 AI）</option>
              <option value="REPLACE_AI_SCOPE">替換所選範圍 AI 字幕</option>
            </select>
          </label>
        </div>
        <small>1–300；較長片段會增加取樣點，實際數量仍受片長及既有字幕影響。</small>
        <label className="subtitle-visual-toggle">
          <input
            aria-label="同時分析素材語音"
            type="checkbox"
            checked={includeSpeechTranscription}
            onChange={(event) => setIncludeSpeechTranscription(event.target.checked)}
          />
          同時分析素材語音（預設不勾）
        </label>
        <button
          className="btn btn--secondary btn--md"
          type="button"
          disabled={generating || buildingPreview || busy || !canGenerate}
          onClick={() => void generate()}
        >
          <IconSparkles />
          AI 知識型字幕草稿
        </button>
      </section>
      <VisualAnalysisPanel {...props} />
      <button className="btn btn--quiet btn--md subtitle-ai-account" type="button" onClick={onOpenAiSettings}>
        <IconSettings />
        AI 帳號／故事設定
      </button>
    </div>
  );
}
