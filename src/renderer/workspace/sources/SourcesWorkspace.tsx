import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ProjectManifest, SourceAsset, ViewMode } from "../../../shared/domain";
import { AssetGrid, type AssetGridProps } from "../../app/AssetGrid";
import { NO_CARD_INSERTIONS, type AssetInsertionData } from "../../app/selectors";
import type { AssetOutputRange } from "../../app/types";
import { ClipInspector } from "./ClipInspector";
import { ClipViewer } from "./ClipViewer";
import { useClipEditing } from "./useClipEditing";

type GridPassThrough = Pick<
  AssetGridProps,
  | "externalOpeningId"
  | "draggingAssetId"
  | "dragTargetAssetId"
  | "onOpenExternalDirect"
  | "onOpenExternalOptions"
  | "onRemove"
  | "onAssetUpdated"
  | "onGridDragStart"
  | "onGridDragEnter"
  | "onGridDragEnd"
>;

export interface SourcesWorkspaceProps extends GridPassThrough {
  project: ProjectManifest;
  assets: SourceAsset[];
  viewMode: ViewMode;
  selectedAssetId?: string;
  onSelectedAssetChange(assetId: string): void;
  insertionDataByAsset: Map<string, AssetInsertionData>;
  outputRangesByAsset: Map<string, AssetOutputRange[]>;
  gridOutputIncludeIntro: boolean;
  /** Library panel header (stats + import) and toolbar (sort, view mode, shortcuts). */
  header: ReactNode;
  toolbar: ReactNode;
  /** Below the grid, inside the library scroll area (待決定區、最近移除…). */
  footer: ReactNode;
  onOpen(asset: SourceAsset): void;
  onOpenVolume(asset: SourceAsset): void;
  onOpenMaterialAnalysis(asset: SourceAsset): void;
  onOpenMediaInsertion(asset: SourceAsset): void;
  onProjectUpdated(project: ProjectManifest): void;
  onMove(assetId: string, delta: -1 | 1): void;
}

/** Selected clip's viewer + inspector; remounted per clip so range / busy state never leaks between clips. */
function SelectedClip({
  asset,
  index,
  assets,
  autoPlay,
  onAutoPlayHandled,
  inspectorOpen,
  onToggleInspector,
  onCloseInspector,
  props,
}: {
  asset: SourceAsset;
  index: number;
  assets: SourceAsset[];
  autoPlay: boolean;
  onAutoPlayHandled(): void;
  inspectorOpen: boolean;
  onToggleInspector(): void;
  onCloseInspector(): void;
  props: SourcesWorkspaceProps;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const editing = useClipEditing({
    asset,
    videoRef,
    onAssetUpdated: props.onAssetUpdated,
    onProjectUpdated: props.onProjectUpdated,
  });
  const insertionData = props.insertionDataByAsset.get(asset.id);
  return (
    <>
      <ClipViewer
        asset={asset}
        videoRef={videoRef}
        range={editing.range}
        originalMuted={editing.mainAudioGates.original === false}
        autoPlay={autoPlay}
        onAutoPlayHandled={onAutoPlayHandled}
        inspectorOpen={inspectorOpen}
        onToggleInspector={onToggleInspector}
        hasPrevious={index > 0}
        hasNext={index < assets.length - 1}
        onStep={(delta) => {
          const target = assets[index + delta];
          if (target) props.onSelectedAssetChange(target.id);
        }}
        onEnlarge={() => props.onOpen(asset)}
      />
      <aside
        id="sw-inspector-pane"
        className={`sw-inspector-pane ${inspectorOpen ? "is-open" : ""}`}
        aria-label="片段設定"
      >
        <ClipInspector
          asset={asset}
          index={index}
          editing={editing}
          canMoveUp={index > 0}
          canMoveDown={index < assets.length - 1}
          externalOpening={props.externalOpeningId === asset.id}
          mediaInsertions={insertionData?.insertions ?? NO_CARD_INSERTIONS}
          availableMediaCount={Math.max(
            0,
            props.project.timelineOrder.length + props.project.pendingAssetIds.length - 1,
          )}
          insertionOccurrenceCount={insertionData?.occurrences ?? 0}
          outputRanges={props.outputRangesByAsset.get(asset.id)}
          outputRangeScopeLabel={
            props.gridOutputIncludeIntro
              ? "串聯成品時間（含片頭＋即將開始提示頁，依目前轉出預設估算）"
              : "串聯成品時間（正片內相對時間，不含片頭＋提示頁）"
          }
          onClose={onCloseInspector}
          onMove={props.onMove}
          onOpen={props.onOpen}
          onOpenExternalDirect={props.onOpenExternalDirect}
          onOpenExternalOptions={props.onOpenExternalOptions}
          onOpenVolume={props.onOpenVolume}
          onOpenMaterialAnalysis={props.onOpenMaterialAnalysis}
          onOpenMediaInsertion={props.onOpenMediaInsertion}
          onRemove={props.onRemove}
        />
      </aside>
    </>
  );
}

/**
 * 01 素材 as a three-column workspace: 素材庫 (grid or list) | 檢視器 | 片段設定.
 * Below 1280px the inspector is an overlay drawer toggled from the viewer header.
 */
export function SourcesWorkspace(props: SourcesWorkspaceProps) {
  const { assets, selectedAssetId, onSelectedAssetChange } = props;
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [autoPlayId, setAutoPlayId] = useState<string>();
  // Nothing selected yet (or the selection was removed): the first clip is shown.
  const selectedIndex = Math.max(
    0,
    assets.findIndex((asset) => asset.id === selectedAssetId),
  );
  const selected = assets[selectedIndex];

  const subtitleCountByAsset = useMemo(() => {
    const counts = new Map<string, number>();
    for (const cue of props.project.subtitleCues)
      if (cue.sourceAssetId) counts.set(cue.sourceAssetId, (counts.get(cue.sourceAssetId) ?? 0) + 1);
    return counts;
  }, [props.project.subtitleCues]);

  const handlePlay = useCallback(
    (assetId: string) => {
      onSelectedAssetChange(assetId);
      setAutoPlayId(assetId);
    },
    [onSelectedAssetChange],
  );
  const handleAutoPlayHandled = useCallback(() => setAutoPlayId(undefined), []);
  const closeInspector = useCallback(() => setInspectorOpen(false), []);

  useEffect(() => {
    if (!inspectorOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setInspectorOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [inspectorOpen]);

  return (
    <div className={`sw-workspace ${inspectorOpen ? "is-drawer-open" : ""}`}>
      <section className="sw-library" aria-label="素材庫">
        {props.header}
        {props.toolbar}
        <div className="sw-library__scroll">
          <AssetGrid
            project={props.project}
            assets={assets}
            viewMode={props.viewMode}
            selectedAssetId={selected?.id}
            externalOpeningId={props.externalOpeningId}
            draggingAssetId={props.draggingAssetId}
            dragTargetAssetId={props.dragTargetAssetId}
            insertionDataByAsset={props.insertionDataByAsset}
            subtitleCountByAsset={subtitleCountByAsset}
            onSelect={onSelectedAssetChange}
            onPlay={handlePlay}
            onOpenExternalDirect={props.onOpenExternalDirect}
            onOpenExternalOptions={props.onOpenExternalOptions}
            onRemove={props.onRemove}
            onAssetUpdated={props.onAssetUpdated}
            onGridDragStart={props.onGridDragStart}
            onGridDragEnter={props.onGridDragEnter}
            onGridDragEnd={props.onGridDragEnd}
          />
          {props.footer}
        </div>
      </section>
      {selected ? (
        <SelectedClip
          key={selected.id}
          asset={selected}
          index={selectedIndex}
          assets={assets}
          autoPlay={autoPlayId === selected.id}
          onAutoPlayHandled={handleAutoPlayHandled}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => setInspectorOpen((open) => !open)}
          onCloseInspector={closeInspector}
          props={props}
        />
      ) : (
        <>
          <section className="sw-viewer" aria-label="檢視器">
            <p className="sw-empty">選擇素材後可在此預覽。</p>
          </section>
          <aside id="sw-inspector-pane" className="sw-inspector-pane" aria-label="片段設定">
            <p className="sw-empty">選擇素材後可在此調整片段設定。</p>
          </aside>
        </>
      )}
      {inspectorOpen && (
        <button className="sw-scrim" type="button" aria-hidden="true" tabIndex={-1} onClick={closeInspector} />
      )}
    </div>
  );
}
