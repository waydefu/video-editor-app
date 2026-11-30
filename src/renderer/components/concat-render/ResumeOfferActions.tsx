import type { RenderResumeOffer, ResumeCompatibilityReport, ResumeStorageAnalysis } from "../../../shared/domain";
import type { V083StorageApi } from "./api-types";

export interface ResumeOfferActionsProps {
  resumeAnalysisBusy: boolean;
  storageActionBusy: boolean;
  analyzeResume: () => Promise<void>;
  resumeOffer: RenderResumeOffer;
  remapBusy: boolean;
  remapMissingResumeSegments: () => Promise<void>;
  resumeCompatibility: ResumeCompatibilityReport | undefined;
  resumeStorageAnalysis: ResumeStorageAnalysis | undefined;
  resumeRender: (
    confirmBeforeResume?: boolean,
    checkpointIdOverride?: string | undefined,
    compatibilityOverride?: ResumeCompatibilityReport | undefined,
  ) => Promise<void>;
  discardResume: () => Promise<void>;
}

export function ResumeOfferActions({
  resumeAnalysisBusy,
  storageActionBusy,
  analyzeResume,
  resumeOffer,
  remapBusy,
  remapMissingResumeSegments,
  resumeCompatibility,
  resumeStorageAnalysis,
  resumeRender,
  discardResume,
}: ResumeOfferActionsProps) {
  return (
    <div className="render-resume-actions">
      {window.sourceApp.analyzeConcatRenderResume && (
        <button
          className="secondary-button"
          type="button"
          disabled={resumeAnalysisBusy || storageActionBusy}
          onClick={() => void analyzeResume()}
        >
          {resumeAnalysisBusy ? "正在分析續轉與 TEMP…" : "分析續轉與 TEMP 空間"}
        </button>
      )}
      {(resumeOffer.missingCompletedSegmentCount ?? 0) > 0 &&
        !!resumeOffer.missingTempRoots?.length &&
        window.sourceApp.remapConcatRenderResume && (
          <button
            className="secondary-button"
            type="button"
            disabled={remapBusy || resumeOffer.legacyRecoveryProtected}
            title={
              resumeOffer.legacyRecoveryProtected
                ? "先建立唯讀來源的獨立續轉工作狀態，再重新對應"
                : "選擇新 TEMP 根目錄；只在完成片段大小、雜湊與媒體格式全部驗證後更新續轉紀錄"
            }
            onClick={() => void remapMissingResumeSegments()}
          >
            {remapBusy ? "驗證片段中…" : "重新指定遺失 TEMP 位置"}
          </button>
        )}
      <button
        className="primary-button"
        type="button"
        disabled={
          Boolean(
            window.sourceApp.analyzeConcatRenderResume &&
            (resumeCompatibility?.checkpointId !== resumeOffer.checkpointId ||
              !["FULL_RESUME", "VALIDATED_SEGMENT_REUSE", "REBUILD_AUDIO"].includes(resumeCompatibility.decision)),
          ) ||
          Boolean(
            (window.sourceApp as V083StorageApi).analyzeConcatRenderStorage &&
            (resumeStorageAnalysis?.checkpointId !== resumeOffer.checkpointId ||
              !resumeStorageAnalysis.canResumeWithoutCleanup),
          )
        }
        title={
          resumeCompatibility?.checkpointId !== resumeOffer.checkpointId
            ? "請先分析續轉與 TEMP 空間"
            : resumeCompatibility.decision === "NEEDS_ANALYSIS"
              ? "相容性未知，已停用續轉"
              : resumeCompatibility.decision === "FULL_RERENDER"
                ? "完整重新轉檔不會沿用此續轉工作"
                : resumeStorageAnalysis?.checkpointId !== resumeOffer.checkpointId
                  ? "續轉前必須先分析 E:/C: TEMP 與舊版暫存"
                  : resumeStorageAnalysis && !resumeStorageAnalysis.canResumeWithoutCleanup
                    ? "請先檢視並確認空間整理建議"
                    : undefined
        }
        onClick={() => void resumeRender()}
      >
        {resumeCompatibility?.checkpointId === resumeOffer.checkpointId &&
        resumeCompatibility.decision === "FULL_RERENDER"
          ? "驗證要求重新轉檔"
          : (resumeOffer.missingCompletedSegmentCount ?? 0) > 0
            ? "重建缺失片段並繼續"
            : "從上次進度繼續"}
      </button>
      <button
        className="secondary-button"
        type="button"
        disabled={resumeOffer.legacyRecoveryProtected}
        title={resumeOffer.legacyRecoveryProtected ? "v0.79 原始續轉資料受保護，不能直接捨棄" : undefined}
        onClick={() => void discardResume()}
      >
        捨棄舊進度
      </button>
    </div>
  );
}
