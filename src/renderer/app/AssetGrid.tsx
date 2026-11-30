import type { ProjectManifest, SourceAsset, ViewMode } from "../../shared/domain";
import { AssetCard } from "../components/AssetCard";
import { NO_CARD_INSERTIONS, type AssetInsertionData } from "./selectors";
import type { AssetOutputRange } from "./types";

/**
 * Every callback here must stay referentially stable across renders for
 * AssetCard's React.memo to pay off (see useGridInteractions / useProjectViews).
 */
export interface AssetGridProps {
  project: ProjectManifest;
  assets: SourceAsset[];
  viewMode: ViewMode;
  externalOpeningId?: string;
  draggingAssetId?: string;
  dragTargetAssetId?: string;
  insertionDataByAsset: Map<string, AssetInsertionData>;
  outputRangesByAsset: Map<string, AssetOutputRange[]>;
  gridOutputIncludeIntro: boolean;
  onImportFiles(): void;
  onOpen: AssetCardHandler<"onOpen">;
  onOpenExternalDirect: AssetCardHandler<"onOpenExternalDirect">;
  onOpenExternalOptions: AssetCardHandler<"onOpenExternalOptions">;
  onOpenVolume: AssetCardHandler<"onOpenVolume">;
  onOpenMaterialAnalysis: AssetCardHandler<"onOpenMaterialAnalysis">;
  onOpenMediaInsertion: AssetCardHandler<"onOpenMediaInsertion">;
  onRemove: AssetCardHandler<"onRemove">;
  onAssetUpdated: AssetCardHandler<"onAssetUpdated">;
  onProjectUpdated: AssetCardHandler<"onProjectUpdated">;
  onMove: AssetCardHandler<"onMove">;
  onGridDragStart: AssetCardHandler<"onGridDragStart">;
  onGridDragEnter: AssetCardHandler<"onGridDragEnter">;
  onGridDragEnd: AssetCardHandler<"onGridDragEnd">;
}

type AssetCardHandler<K extends keyof import("react").ComponentProps<typeof AssetCard>> = NonNullable<
  import("react").ComponentProps<typeof AssetCard>[K]
>;

export function AssetGrid({
  project,
  assets,
  viewMode,
  externalOpeningId,
  draggingAssetId,
  dragTargetAssetId,
  insertionDataByAsset,
  outputRangesByAsset,
  gridOutputIncludeIntro,
  onImportFiles,
  onOpen,
  onOpenExternalDirect,
  onOpenExternalOptions,
  onOpenVolume,
  onOpenMaterialAnalysis,
  onOpenMediaInsertion,
  onRemove,
  onAssetUpdated,
  onProjectUpdated,
  onMove,
  onGridDragStart,
  onGridDragEnter,
  onGridDragEnd,
}: AssetGridProps) {
  return (
    <>
      {viewMode === "GRID" && assets.length > 1 && (
        <p className="grid-reorder-help">
          長按卡片或縮圖後拖曳，即時調整前後順序；放開後自動保存。也可使用卡片下方的上移／下移。
        </p>
      )}

      {assets.length === 0 ? (
        <div className="empty-state">
          <div className="empty-frames">
            <span />
            <span />
            <span />
          </div>
          <h2>{project.sources.length ? "正片清單目前為空" : "尚未加入素材"}</h2>
          <p>
            {project.sources.length
              ? "所有素材都已從正片移除或仍待決定。來源檔仍在原位置，可從最近移除區恢復。"
              : "選擇數個影片／照片，或直接選擇一個來源資料夾。App 只讀取檔案並建立自己的預覽快取。"}
          </p>
          {!project.sources.length && (
            <button className="primary-button" type="button" onClick={onImportFiles}>
              開始選擇素材
            </button>
          )}
        </div>
      ) : (
        <div className={`asset-collection ${viewMode === "LIST" ? "list-view" : "grid-view"}`}>
          {assets.map((asset, index) => (
            <AssetCard
              key={asset.id}
              asset={asset}
              index={index}
              previousFileName={assets[index - 1]?.fileName}
              nextFileName={assets[index + 1]?.fileName}
              viewMode={viewMode}
              onOpen={onOpen}
              onOpenExternalDirect={onOpenExternalDirect}
              onOpenExternalOptions={onOpenExternalOptions}
              externalOpening={externalOpeningId === asset.id}
              onOpenVolume={onOpenVolume}
              onOpenMaterialAnalysis={onOpenMaterialAnalysis}
              onOpenMediaInsertion={onOpenMediaInsertion}
              mediaInsertions={insertionDataByAsset.get(asset.id)?.insertions ?? NO_CARD_INSERTIONS}
              availableMediaCount={Math.max(0, project.timelineOrder.length + project.pendingAssetIds.length - 1)}
              insertionOccurrenceCount={insertionDataByAsset.get(asset.id)?.occurrences ?? 0}
              onRemove={onRemove}
              onAssetUpdated={onAssetUpdated}
              onProjectUpdated={onProjectUpdated}
              canMoveUp={index > 0}
              canMoveDown={index < assets.length - 1}
              onMove={onMove}
              dragging={draggingAssetId === asset.id}
              dragTarget={Boolean(draggingAssetId && dragTargetAssetId === asset.id && draggingAssetId !== asset.id)}
              onGridDragStart={onGridDragStart}
              onGridDragEnter={onGridDragEnter}
              onGridDragEnd={onGridDragEnd}
              outputRanges={outputRangesByAsset.get(asset.id)}
              outputRangeScopeLabel={
                gridOutputIncludeIntro
                  ? "串聯成品時間（含片頭＋即將開始提示頁，依目前轉出預設估算）"
                  : "串聯成品時間（正片內相對時間，不含片頭＋提示頁）"
              }
            />
          ))}
        </div>
      )}
    </>
  );
}
