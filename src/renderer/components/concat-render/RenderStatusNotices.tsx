import type { ConcatRenderProgress } from "../../../shared/domain";
import { formatRenderClock } from "../../format";

export interface RenderStatusNoticesProps {
  blocker: string | undefined;
  error: string | undefined;
  progress: ConcatRenderProgress | undefined;
  displayedAttemptElapsedMs: number | undefined;
  displayedCumulativeElapsedMs: number | undefined;
  backgroundNotice: string | undefined;
}

export function RenderStatusNotices({
  blocker,
  error,
  progress,
  displayedAttemptElapsedMs,
  displayedCumulativeElapsedMs,
  backgroundNotice,
}: RenderStatusNoticesProps) {
  return (
    <>
      {blocker && (
        <div className="notice warning" role="alert">
          {blocker}
        </div>
      )}
      {error && (
        <div className="notice error concat-error" role="alert">
          {(progress?.timingStatus === "CANCELLED" || progress?.timingStatus === "FAILED") && (
            <strong>{progress.timingStatus === "CANCELLED" ? "轉檔已取消" : "轉檔失敗"}</strong>
          )}
          <span>{error}</span>
          {displayedAttemptElapsedMs !== undefined && (
            <span>本次耗時：{formatRenderClock(displayedAttemptElapsedMs)}</span>
          )}
          {displayedCumulativeElapsedMs !== undefined && displayedCumulativeElapsedMs !== displayedAttemptElapsedMs && (
            <span>累積轉檔耗時：{formatRenderClock(displayedCumulativeElapsedMs)}</span>
          )}
        </div>
      )}
      {backgroundNotice && (
        <div className="notice success" role="status">
          {backgroundNotice}
        </div>
      )}
    </>
  );
}
