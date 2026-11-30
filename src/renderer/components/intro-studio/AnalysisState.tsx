import { phaseLabel } from "./helpers";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Analysis progress with cancel. */
export function AnalysisState({
  cancelling,
  progress,
  setCancelling,
  videos,
}: Pick<IntroStudioModel, "cancelling" | "progress" | "setCancelling" | "videos">) {
  return (
    <div className="intro-analysis-state" aria-live="polite">
      <span className="analysis-orbit">
        <i />
        <i />
        <i />
      </span>
      <span className="eyebrow">LOCAL CANDIDATES → OPENAI STORY MATCH</span>
      <h3>{phaseLabel(progress)}</h3>
      <p>
        {progress?.processed ?? 0} / {progress?.total ?? videos.length} 支影片
      </p>
      <progress max={Math.max(1, progress?.total ?? videos.length)} value={progress?.processed ?? 0} />
      <button
        className="cancel-button"
        type="button"
        disabled={cancelling}
        onClick={() => {
          setCancelling(true);
          void window.sourceApp.cancelIntroAnalysis();
        }}
      >
        {cancelling ? "正在取消…" : "取消分析"}
      </button>
      <small>OpenAI 不可用時會保留本機候選並明確標示，不會假裝已完成語意判斷。</small>
    </div>
  );
}
