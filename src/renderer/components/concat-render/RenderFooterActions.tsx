import type { ConcatRenderEstimate, OutputSelection, RenderResumeOffer } from "../../../shared/domain";
import type { RenderItem } from "./render-plan";

export interface RenderFooterActionsProps {
  rendering: boolean;
  cancelling: boolean;
  cancelRender: () => Promise<void>;
  onClose: () => void;
  output: OutputSelection | undefined;
  renderEstimate: ConcatRenderEstimate | undefined;
  renderItems: RenderItem[];
  estimateBusy: boolean;
  estimateError: string | undefined;
  prepareRemoteRender: () => Promise<void>;
  remotePreparedAt: string | undefined;
  resumeOffer: RenderResumeOffer | undefined;
  startRender: () => Promise<void>;
}

export function RenderFooterActions({
  rendering,
  cancelling,
  cancelRender,
  onClose,
  output,
  renderEstimate,
  renderItems,
  estimateBusy,
  estimateError,
  prepareRemoteRender,
  remotePreparedAt,
  resumeOffer,
  startRender,
}: RenderFooterActionsProps) {
  return (
    <div className="concat-footer-actions">
      {rendering ? (
        <button
          className="btn btn--danger btn--md"
          type="button"
          disabled={cancelling}
          onClick={() => void cancelRender()}
        >
          {cancelling ? "正在取消…" : "取消產出"}
        </button>
      ) : (
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            返回
          </button>
          <button
            className="btn btn--secondary btn--md"
            type="button"
            disabled={!output || !renderEstimate || renderItems.length < 1 || estimateBusy || Boolean(estimateError)}
            onClick={() => void prepareRemoteRender()}
          >
            {remotePreparedAt ? "已準備 iPhone 啟動" : "準備 iPhone 遠端啟動"}
          </button>
          <button
            className={`btn btn--md ${resumeOffer ? "btn--secondary" : "btn--primary"}`}
            type="button"
            aria-busy={estimateBusy}
            disabled={
              !output ||
              renderItems.length < 1 ||
              estimateBusy ||
              rendering ||
              renderEstimate?.canRender === false ||
              Boolean(estimateError)
            }
            onClick={() => void startRender()}
          >
            OK，開始產出
          </button>
        </>
      )}
    </div>
  );
}
