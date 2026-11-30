import type { RenderResumeOffer, ResumeStorageAnalysis, ResumeStorageVolumeAnalysis } from "../../../shared/domain";
import { formatBytes } from "../../format";
import type { RenderTempApi, V083StorageApi } from "./api-types";
import { GIB } from "./constants";
import type { Dispatch, SetStateAction } from "react";

export interface StorageWizardDialogProps {
  storageWizardOpen: boolean;
  resumeStorageAnalysis: ResumeStorageAnalysis | undefined;
  resumeOffer: RenderResumeOffer;
  storageWizardTotalBytes: number;
  storageWizardPrimary: ResumeStorageVolumeAnalysis | undefined;
  storageWizardFallback: ResumeStorageVolumeAnalysis | undefined;
  projectedFreeAfter: (locationId: string) => number | undefined;
  storageWizardArtifactIds: string[];
  storageActionBusy: boolean;
  setStorageWizardArtifactIds: Dispatch<SetStateAction<string[]>>;
  isRegisteredTempPath: (targetPath: string) => boolean;
  revealStoragePath: (targetPath: string) => Promise<void>;
  clipboardWriteAvailable: boolean;
  copyStoragePath: (targetPath: string) => Promise<void>;
  storageWizardAutoResume: boolean;
  setStorageWizardAutoResume: Dispatch<SetStateAction<boolean>>;
  chooseRecoveryDestination: () => Promise<boolean>;
  scanManualMoveAndContinue: (allowAutoResume?: boolean) => Promise<void>;
  submitStorageWizard: () => Promise<void>;
  setStorageWizardOpen: Dispatch<SetStateAction<boolean>>;
}

export function StorageWizardDialog({
  storageWizardOpen,
  resumeStorageAnalysis,
  resumeOffer,
  storageWizardTotalBytes,
  storageWizardPrimary,
  storageWizardFallback,
  projectedFreeAfter,
  storageWizardArtifactIds,
  storageActionBusy,
  setStorageWizardArtifactIds,
  isRegisteredTempPath,
  revealStoragePath,
  clipboardWriteAvailable,
  copyStoragePath,
  storageWizardAutoResume,
  setStorageWizardAutoResume,
  chooseRecoveryDestination,
  scanManualMoveAndContinue,
  submitStorageWizard,
  setStorageWizardOpen,
}: StorageWizardDialogProps) {
  return (
    <>
      {storageWizardOpen && resumeStorageAnalysis?.checkpointId === resumeOffer.checkpointId && (
        <section
          className="storage-recovery-wizard"
          role="dialog"
          aria-modal="true"
          aria-labelledby="storage-recovery-title"
        >
          <div className="storage-recovery-wizard-card">
            <strong id="storage-recovery-title">TEMP 空間復原精靈</strong>
            <small>{resumeStorageAnalysis.plan.reason}</small>
            <p className="storage-recovery-instructions">
              人工搬移步驟：在檔案總管逐一將表列來源檔搬到對應目的地（也可先複製），保持檔名與資料夾位置；完成後按「我已完成搬移」讓程式掃描登錄
              TEMP、驗證內容並更新
              checkpoint。若採用複製，請勿在驗證前刪除來源；若採用移動，請先確認搬移完整，並保留可復原副本。
            </p>
            {storageWizardTotalBytes >= 10 * GIB && (
              <p className="storage-recovery-manual-recommendation">
                所選搬移量為 {formatBytes(storageWizardTotalBytes)}（至少 10
                GiB）。建議人工複製表列檔案，以便自行安排長時間複製；完成後使用「我已完成搬移」執行驗證與 checkpoint
                更新。
              </p>
            )}
            {storageWizardPrimary && (
              <div className="storage-recovery-projection" aria-label="搬移後預估可用空間">
                <small>
                  以下是 APP 完成驗證搬移並安全處理來源後的估算；人工複製但保留來源時，來源磁碟空間不會增加。
                </small>
                {[storageWizardPrimary, ...(storageWizardFallback ? [storageWizardFallback] : [])].map((volume) => {
                  const projected = projectedFreeAfter(volume.locationId) ?? volume.freeBytes;
                  return (
                    <span
                      key={volume.locationId}
                      className={projected < volume.softReserveBytes ? "warning-text" : undefined}
                    >
                      {volume.role === "PRIMARY" ? "主要" : "次要"} TEMP {volume.volume}：目前{" "}
                      {formatBytes(volume.freeBytes)} → 搬移後約 {formatBytes(projected)}；Reserve{" "}
                      {formatBytes(volume.softReserveBytes)}
                      {projected < volume.softReserveBytes ? "（低於 Reserve）" : ""}
                    </span>
                  );
                })}
              </div>
            )}
            <div className="storage-recovery-table" role="table" aria-label="復原項目明細">
              <div className="storage-recovery-row storage-recovery-header" role="row">
                <span>項目／檔案</span>
                <span>大小</span>
                <span>來源</span>
                <span>目的地</span>
                <span>狀態</span>
              </div>
              {resumeStorageAnalysis.plan.moveItems.map((planned) => {
                const artifactId = planned.artifactId;
                const inventoryItem = resumeStorageAnalysis.inventory.items.find(
                  (item) => item.artifactId === artifactId,
                );
                const checked = storageWizardArtifactIds.includes(artifactId);
                return (
                  <div className="storage-recovery-row" role="row" key={artifactId}>
                    <label>
                      <input
                        type="checkbox"
                        aria-label={`手動選取 ${inventoryItem?.fileName ?? planned?.sourcePath ?? artifactId}`}
                        checked={checked}
                        disabled={storageActionBusy}
                        onChange={(event) =>
                          setStorageWizardArtifactIds((current) =>
                            event.target.checked ? [...current, artifactId] : current.filter((id) => id !== artifactId),
                          )
                        }
                      />
                      <span>
                        <strong>{inventoryItem?.fileName ?? planned?.sourcePath ?? artifactId}</strong>
                        <code>{planned?.sourcePath ?? inventoryItem?.path ?? "路徑未提供"}</code>
                      </span>
                    </label>
                    <span>{formatBytes(planned?.sizeBytes ?? inventoryItem?.sizeBytes ?? 0)}</span>
                    <span className="storage-recovery-path-cell">
                      <code>{planned?.sourcePath ?? inventoryItem?.path ?? "—"}</code>
                      {planned?.sourcePath && (
                        <div className="storage-recovery-path-actions">
                          {(window.sourceApp as V083StorageApi).revealRegisteredRenderTempPath &&
                            isRegisteredTempPath(planned.sourcePath) && (
                              <button
                                type="button"
                                className="tertiary-button"
                                onClick={() => void revealStoragePath(planned.sourcePath)}
                              >
                                開啟來源資料夾
                              </button>
                            )}
                          {clipboardWriteAvailable && (
                            <button
                              type="button"
                              className="tertiary-button"
                              onClick={() => void copyStoragePath(planned.sourcePath)}
                            >
                              複製來源路徑
                            </button>
                          )}
                        </div>
                      )}
                    </span>
                    <span className="storage-recovery-path-cell">
                      <code>{planned?.destinationPath ?? "—"}</code>
                      {planned?.destinationPath && (
                        <div className="storage-recovery-path-actions">
                          {(window.sourceApp as V083StorageApi).revealRegisteredRenderTempPath &&
                            isRegisteredTempPath(planned.destinationPath) && (
                              <button
                                type="button"
                                className="tertiary-button"
                                onClick={() => void revealStoragePath(planned.destinationPath)}
                              >
                                開啟目的資料夾
                              </button>
                            )}
                          {clipboardWriteAvailable && (
                            <button
                              type="button"
                              className="tertiary-button"
                              onClick={() => void copyStoragePath(planned.destinationPath)}
                            >
                              複製目的地路徑
                            </button>
                          )}
                        </div>
                      )}
                    </span>
                    <span>
                      {storageActionBusy ? "執行安全搬移／更新流程中" : (inventoryItem?.status ?? "等待確認")}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="storage-recovery-lifecycle" aria-label="復原流程進度" aria-live="polite">
              <strong>流程進度</strong>
              <ol>
                <li>複製到目的地暫存檔</li>
                <li>驗證大小、SHA-256 與媒體格式</li>
                <li>發佈目的檔並更新、讀回驗證 checkpoint</li>
                <li>checkpoint 安全更新後才清除來源副本</li>
                <li>重新掃描 TEMP 並分析續轉空間</li>
              </ol>
              <span>
                {storageActionBusy
                  ? "目前狀態：主程式正在依序執行整個流程；現有 API 不提供逐階段進度。"
                  : "目前狀態：尚未開始"}
              </span>
            </div>
            <label className="storage-recovery-auto-resume">
              <input
                type="checkbox"
                checked={storageWizardAutoResume}
                disabled={storageActionBusy}
                onChange={(event) => setStorageWizardAutoResume(event.target.checked)}
              />
              空間整理成功且重新分析確認可續轉後，自動繼續轉檔
            </label>
            <div className="render-resume-actions">
              {(window.sourceApp as RenderTempApi).chooseRenderTempLocation &&
                (window.sourceApp as RenderTempApi).setRenderTempLocations && (
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={storageActionBusy}
                    onClick={() => void chooseRecoveryDestination()}
                  >
                    選擇並登錄次要 TEMP…
                  </button>
                )}
              {(window.sourceApp as V083StorageApi).scanAndRemapConcatRenderArtifacts && (
                <button
                  className="secondary-button"
                  type="button"
                  disabled={storageActionBusy}
                  onClick={() => void scanManualMoveAndContinue()}
                >
                  我已完成搬移，重新掃描並繼續
                </button>
              )}
              <button
                className="secondary-button"
                type="button"
                disabled={storageActionBusy || storageWizardArtifactIds.length === 0}
                title="目前 App 自動搬移沒有逐位元組進度或只取消複製的功能；大型檔案建議優先手動搬移。"
                onClick={() => void submitStorageWizard()}
              >
                {storageActionBusy ? "正在執行復原流程…" : `由 APP 搬移 ${storageWizardArtifactIds.length} 個項目`}
              </button>
              <button
                className="secondary-button"
                type="button"
                disabled={storageActionBusy}
                onClick={() => setStorageWizardOpen(false)}
              >
                返回分析
              </button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
