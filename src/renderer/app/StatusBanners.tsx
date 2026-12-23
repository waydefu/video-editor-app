import { Check, CircleAlert, CirclePause, LoaderCircle } from "lucide-react";
import type { BackgroundJobSnapshot, ImportProgress, PostSuccessPowerStatus } from "../../shared/domain";
import { formatRenderClock } from "../format";

export function PowerActionBanner({ status }: { status: PostSuccessPowerStatus }) {
  if (status.state === "IDLE") return null;
  return (
    <section
      className={`power-action-banner is-${status.state.toLowerCase()}`}
      role={status.state === "FAILED" ? "alert" : "status"}
      aria-live="polite"
    >
      <div>
        <strong>
          {status.state === "SCHEDULED"
            ? `${status.secondsRemaining ?? 0} 秒後${status.action === "HIBERNATE" ? "自動休眠" : status.action === "SLEEP" ? "自動睡眠" : "自動關機"}`
            : status.state === "EXECUTING"
              ? "正在執行自動電源動作"
              : status.state === "FAILED"
                ? "自動電源動作失敗"
                : "自動電源動作已取消"}
        </strong>
        <small>{status.message}</small>
      </div>
      {status.state === "SCHEDULED" && (
        <button
          className="btn btn--secondary btn--sm"
          type="button"
          onClick={() => void window.sourceApp.cancelPostSuccessPower?.()}
        >
          取消自動電源動作
        </button>
      )}
      {(status.state === "CANCELLED" || status.state === "FAILED") && (
        <button
          className="btn btn--secondary btn--sm"
          type="button"
          onClick={() => void window.sourceApp.dismissPostSuccessPower?.()}
        >
          關閉
        </button>
      )}
    </section>
  );
}

export function ImportProgressBanner({ busy, progress }: { busy: boolean; progress?: ImportProgress }) {
  if (!busy) return null;
  return (
    <section className="progress-banner" aria-live="polite">
      <span className="spinner" />
      <div>
        <strong>{progress?.phase === "ADDING" ? "正在加入來源清單" : "正在找尋支援的媒體"}</strong>
        <span>{progress?.currentName ?? "請稍候…"}</span>
      </div>
      <span>
        {progress?.processed ?? 0} / {progress?.discovered ?? 0}
      </span>
    </section>
  );
}

export function BackgroundJobsBanner({
  jobs,
  renderInProgress,
}: {
  jobs: BackgroundJobSnapshot[];
  renderInProgress: boolean;
}) {
  if (jobs.length === 0) return null;
  return (
    <section className="background-jobs-banner" aria-live="polite" aria-label="背景工作進度">
      <div>
        <strong>背景工作</strong>
        <span>
          {renderInProgress
            ? "轉檔尚未完成：Windows 防睡眠保護已開啟，App 也暫時不可關閉。"
            : "關閉功能視窗不會中斷；完成後結果會保存到專案或預覽檔案庫。"}
        </span>
      </div>
      <div className="background-jobs-list">
        {jobs.slice(0, 4).map((job) => (
          <span className={`background-job is-${job.status.toLowerCase()}`} key={job.id}>
            <b aria-hidden="true">
              {job.status === "RUNNING" ? (
                <LoaderCircle size={14} strokeWidth={1.5} className="spin" />
              ) : job.status === "COMPLETED" ? (
                <Check size={14} strokeWidth={1.5} />
              ) : job.status === "CANCELLED" ? (
                <CirclePause size={14} strokeWidth={1.5} />
              ) : (
                <CircleAlert size={14} strokeWidth={1.5} />
              )}
            </b>
            {job.label}
            {job.status === "RUNNING" && job.percent !== undefined
              ? ` ${job.percent}%`
              : job.status === "COMPLETED"
                ? " 完成"
                : job.status === "FAILED"
                  ? " 失敗"
                  : " 已取消"}
            {job.kind === "CONCAT_RENDER" && job.attemptElapsedMs !== undefined
              ? ` · 已耗時 ${formatRenderClock(job.attemptElapsedMs)}`
              : ""}
          </span>
        ))}
      </div>
    </section>
  );
}

interface NoticeAreaProps {
  notice?: string;
  error?: string;
  /** Offer 「撤銷，恢復正片」 for this asset while it is still excluded from Main. */
  restorableAssetId?: string;
  onRestore(assetId: string): void;
}

export function NoticeArea({ notice, error, restorableAssetId, onRestore }: NoticeAreaProps) {
  return (
    <>
      {notice && (
        <div className="notice success notice-with-action" role="status">
          <span>{notice}</span>
          {restorableAssetId && (
            <button className="btn btn--secondary btn--sm" type="button" onClick={() => onRestore(restorableAssetId)}>
              撤銷，恢復正片
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
    </>
  );
}
