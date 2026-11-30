import { formatDuration } from "../../format";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Recently removed segments that can be restored; collapsed by default. */
export function RecentRemovals({
  busy,
  project,
  restoreSuggestion,
}: Pick<IntroStudioModel, "busy" | "project" | "restoreSuggestion">) {
  return (
    <details className="intro-recent-removals">
      <summary>
        最近從片頭移除 <span className="intro-count">{project.recentIntroRemovals.length}</span>
        <small>重新分析不會自動復活；只有按下恢復才重新加入。</small>
      </summary>
      {[...project.recentIntroRemovals].reverse().map((record) => (
        <div key={record.segment.id}>
          <span>
            <strong>{record.segment.fileName}</strong>
            <small>
              {formatDuration(record.segment.inMs)} → {formatDuration(record.segment.outMs)}
            </small>
          </span>
          <button
            className="btn btn--secondary btn--sm"
            type="button"
            disabled={busy}
            onClick={() => void restoreSuggestion(record.segment.id)}
          >
            恢復片頭區段
          </button>
        </div>
      ))}
    </details>
  );
}
