import type { TemporaryArtifactInventory } from "../../../shared/domain";
import { formatBytes } from "../../format";
import type { Dispatch, SetStateAction } from "react";

export interface TemporaryInventoryPanelProps {
  temporaryInventory: TemporaryArtifactInventory | undefined;
  storageActionBusy: boolean;
  selectedArtifactIds: string[];
  setSelectedArtifactIds: Dispatch<SetStateAction<string[]>>;
  executeSelectedCleanup: (action: "DELETE" | "MOVE") => Promise<void>;
}

export function TemporaryInventoryPanel({
  temporaryInventory,
  storageActionBusy,
  selectedArtifactIds,
  setSelectedArtifactIds,
  executeSelectedCleanup,
}: TemporaryInventoryPanelProps) {
  return (
    <>
      {temporaryInventory && (
        <section className="temporary-artifact-inventory" aria-label="舊版 TEMP 清理清單">
          <strong>SceneryWalker TEMP 清理清單</strong>
          <small>
            掃描 {temporaryInventory.items.length} 個項目；可立即釋放{" "}
            {formatBytes(temporaryInventory.immediatelyReclaimableBytes)}，可搬移{" "}
            {formatBytes(temporaryInventory.movableBytes)}。用途不明、目前使用中或 Resume 仍引用的項目會保留。
          </small>
          <div className="temporary-artifact-list">
            {temporaryInventory.items.map((item) => {
              const removable = item.safeToDelete && !item.referencedByCurrentCheckpoint;
              const movable = item.safeToMove && !item.referencedByCurrentCheckpoint;
              return (
                <label className="temporary-artifact-row" key={item.artifactId}>
                  <input
                    type="checkbox"
                    aria-label={`選取 ${item.appVersion ?? "未知版本"} ${item.path}`}
                    disabled={storageActionBusy || (!removable && !movable)}
                    checked={selectedArtifactIds.includes(item.artifactId)}
                    onChange={(event) =>
                      setSelectedArtifactIds((current) =>
                        event.target.checked
                          ? [...current, item.artifactId]
                          : current.filter((id) => id !== item.artifactId),
                      )
                    }
                  />
                  <span>
                    <strong>
                      {item.appVersion ?? "版本未知"} · {item.artifactType} · {formatBytes(item.sizeBytes)} ·{" "}
                      {item.status}
                    </strong>
                    <code>{item.path}</code>
                    <small>
                      {item.reason}
                      {item.referencedByCurrentCheckpoint ? "；目前 Resume 需要，禁止刪除" : ""}
                      {item.supersededByArtifactId ? `；已由 ${item.supersededByArtifactId} 取代` : ""}
                    </small>
                  </span>
                  <span>{removable ? "可安全刪除" : movable ? "可安全搬移" : "保留"}</span>
                </label>
              );
            })}
          </div>
          <small>
            目前選取 {selectedArtifactIds.length} 個項目 ·{" "}
            {formatBytes(
              temporaryInventory.items
                .filter((item) => selectedArtifactIds.includes(item.artifactId))
                .reduce((sum, item) => sum + item.sizeBytes, 0),
            )}
          </small>
          <div className="render-resume-actions">
            <button
              className="secondary-button"
              type="button"
              disabled={
                storageActionBusy ||
                !selectedArtifactIds.length ||
                !temporaryInventory.items
                  .filter((item) => selectedArtifactIds.includes(item.artifactId))
                  .every((item) => item.safeToDelete && !item.referencedByCurrentCheckpoint)
              }
              onClick={() => void executeSelectedCleanup("DELETE")}
            >
              確認刪除已選項目
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={
                storageActionBusy ||
                !selectedArtifactIds.length ||
                !temporaryInventory.items
                  .filter((item) => selectedArtifactIds.includes(item.artifactId))
                  .every((item) => item.safeToMove && !item.referencedByCurrentCheckpoint)
              }
              onClick={() => void executeSelectedCleanup("MOVE")}
            >
              移動已選項目…
            </button>
          </div>
        </section>
      )}
    </>
  );
}
