import { formatDuration } from "../../format";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Recently removed segments that can be restored. */
export function RecentRemovals({
  busy,
  project,
  restoreSuggestion,
}: Pick<IntroStudioModel, "busy" | "project" | "restoreSuggestion">) {
  return (
    <section className="intro-recent-removals" aria-label="最近從片頭移除">
      <h3>最近從片頭移除</h3>
      <p>重新分析不會自動復活；只有按下恢復才重新加入。</p>
      {[...project.recentIntroRemovals].reverse().map((record) => (
        <div key={record.segment.id}>
          <span>
            <strong>{record.segment.fileName}</strong>
            <small>
              {formatDuration(record.segment.inMs)} → {formatDuration(record.segment.outMs)}
            </small>
          </span>
          <button type="button" disabled={busy} onClick={() => void restoreSuggestion(record.segment.id)}>
            恢復片頭區段
          </button>
        </div>
      ))}
    </section>
  );
}
