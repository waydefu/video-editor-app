import type { KeyboardEvent } from "react";
import type { ProjectManifest, SourceAsset, ViewMode } from "../../shared/domain";
import { AssetCard } from "../components/AssetCard";
import { NO_CARD_INSERTIONS, type AssetInsertionData } from "./selectors";

/**
 * Every callback here must stay referentially stable across renders for
 * AssetCard's React.memo to pay off (see useGridInteractions / useProjectViews).
 */
export interface AssetGridProps {
  project: ProjectManifest;
  assets: SourceAsset[];
  viewMode: ViewMode;
  selectedAssetId?: string;
  externalOpeningId?: string;
  draggingAssetId?: string;
  dragTargetAssetId?: string;
  insertionDataByAsset: Map<string, AssetInsertionData>;
  subtitleCountByAsset: Map<string, number>;
  onSelect(assetId: string): void;
  onPlay(assetId: string): void;
  onOpenExternalDirect: AssetCardHandler<"onOpenExternalDirect">;
  onOpenExternalOptions: AssetCardHandler<"onOpenExternalOptions">;
  onRemove: AssetCardHandler<"onRemove">;
  onAssetUpdated: AssetCardHandler<"onAssetUpdated">;
  onGridDragStart: AssetCardHandler<"onGridDragStart">;
  onGridDragEnter: AssetCardHandler<"onGridDragEnter">;
  onGridDragEnd: AssetCardHandler<"onGridDragEnd">;
  onTrimPreview: AssetCardHandler<"onTrimPreview">;
  onTrim: AssetCardHandler<"onTrim">;
}

type AssetCardHandler<K extends keyof import("react").ComponentProps<typeof AssetCard>> = NonNullable<
  import("react").ComponentProps<typeof AssetCard>[K]
>;

const ARROW_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/** Index the arrow key moves to; Up/Down jump one visual row in the grid (columns read from the CSS grid). */
export function nextSelectionIndex(key: string, current: number, count: number, columns: number): number {
  const last = count - 1;
  const step = key === "ArrowUp" || key === "ArrowDown" ? Math.max(1, columns) : 1;
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return last;
    case "ArrowLeft":
    case "ArrowUp":
      return Math.max(0, current - step);
    default:
      return Math.min(last, current + step);
  }
}

export function AssetGrid({
  project,
  assets,
  viewMode,
  selectedAssetId,
  externalOpeningId,
  draggingAssetId,
  dragTargetAssetId,
  insertionDataByAsset,
  subtitleCountByAsset,
  onSelect,
  onPlay,
  onOpenExternalDirect,
  onOpenExternalOptions,
  onRemove,
  onAssetUpdated,
  onGridDragStart,
  onGridDragEnter,
  onGridDragEnd,
  onTrimPreview,
  onTrim,
}: AssetGridProps) {
  const selectedIndex = assets.findIndex((asset) => asset.id === selectedAssetId);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // React portals (the ⋯ menu) bubble here too; inputs keep their own arrow keys.
    if (
      !ARROW_KEYS.has(event.key) ||
      !event.currentTarget.contains(target) ||
      target.closest("input, select, textarea")
    )
      return;
    if (target.closest("[role='menu']") || assets.length === 0) return;
    event.preventDefault();
    const columns =
      viewMode === "LIST"
        ? 1
        : getComputedStyle(event.currentTarget).gridTemplateColumns.split(" ").filter(Boolean).length || 1;
    const next = assets[nextSelectionIndex(event.key, Math.max(0, selectedIndex), assets.length, columns)];
    onSelect(next.id);
    const card = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-asset-id]")).find(
      (element) => element.dataset.assetId === next.id,
    );
    card?.focus();
    card?.scrollIntoView?.({ block: "nearest" });
  };

  return (
    <>
      {assets.length === 0 ? (
        // With no sources at all, ProjectHero already shows the single import drop zone.
        project.sources.length > 0 && (
          <div className="empty-state">
            <h2>正片清單目前為空</h2>
            <p>所有素材都已從正片移除或仍待決定。來源檔仍在原位置，可從最近移除區恢復。</p>
          </div>
        )
      ) : (
        <div
          className={`asset-collection ${viewMode === "LIST" ? "list-view" : "grid-view"}`}
          role="group"
          aria-label="素材清單"
          onKeyDown={handleKeyDown}
        >
          {assets.map((asset, index) => (
            <AssetCard
              key={asset.id}
              asset={asset}
              index={index}
              previousFileName={assets[index - 1]?.fileName}
              nextFileName={assets[index + 1]?.fileName}
              viewMode={viewMode}
              selected={asset.id === selectedAssetId}
              tabbable={selectedIndex < 0 ? index === 0 : index === selectedIndex}
              insertionCount={(insertionDataByAsset.get(asset.id)?.insertions ?? NO_CARD_INSERTIONS).length}
              subtitleCount={subtitleCountByAsset.get(asset.id) ?? 0}
              onSelect={onSelect}
              onPlay={onPlay}
              onOpenExternalDirect={onOpenExternalDirect}
              onOpenExternalOptions={onOpenExternalOptions}
              externalOpening={externalOpeningId === asset.id}
              onRemove={onRemove}
              onAssetUpdated={onAssetUpdated}
              dragging={draggingAssetId === asset.id}
              dragTarget={Boolean(draggingAssetId && dragTargetAssetId === asset.id && draggingAssetId !== asset.id)}
              onGridDragStart={onGridDragStart}
              onGridDragEnter={onGridDragEnter}
              onGridDragEnd={onGridDragEnd}
              onTrimPreview={onTrimPreview}
              onTrim={onTrim}
            />
          ))}
        </div>
      )}
    </>
  );
}
