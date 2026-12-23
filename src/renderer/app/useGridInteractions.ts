import { useCallback, useRef, useState } from "react";
import type { SourceAsset, ViewMode } from "../../shared/domain";
import { errorMessage } from "./types";
import type { ProjectStore } from "./useProjectStore";

interface GridInteractionsOptions {
  store: ProjectStore;
  viewMode: ViewMode;
  sortedAssets: SourceAsset[];
  setSelectedAsset(asset: SourceAsset): void;
  setExternalOpeningId(id: string | undefined): void;
  setNotice(value: string | undefined): void;
  setError(value: string | undefined): void;
}

interface GridHandlers {
  sortedAssets: SourceAsset[];
  moveAsset(assetId: string, toIndex: number): Promise<void>;
  openExternalDirect(asset: SourceAsset): Promise<void>;
  beginGridDrag(assetId: string): void;
  moveGridDragOver(assetId: string): void;
  finishGridDrag(): Promise<void>;
}

/**
 * Card-level interactions of the asset grid: drag reorder, up/down
 * moves and the direct external-player open.
 *
 * The `handleCard*` callbacks are intentionally referentially stable: AssetCard
 * is wrapped in React.memo, so they read the latest closures through
 * `gridHandlersRef` (reassigned on every render) instead of capturing state.
 */
export function useGridInteractions({
  store,
  viewMode,
  sortedAssets,
  setSelectedAsset,
  setExternalOpeningId,
  setNotice,
  setError,
}: GridInteractionsOptions) {
  const { project, isCurrent, setProject } = store;
  const [draggingAssetId, setDraggingAssetId] = useState<string>();
  const [dragTargetAssetId, setDragTargetAssetId] = useState<string>();
  const draggingAssetIdRef = useRef<string | undefined>(undefined);
  const dragOrderRef = useRef<string[]>([]);
  const dragOriginIndexRef = useRef<number | undefined>(undefined);

  /** Abandons an in-flight drag (the active project changed underneath it). */
  const resetGridDrag = () => {
    setDraggingAssetId(undefined);
    setDragTargetAssetId(undefined);
    draggingAssetIdRef.current = undefined;
    dragOrderRef.current = [];
    dragOriginIndexRef.current = undefined;
  };

  const moveAsset = async (assetId: string, toIndex: number) => {
    try {
      const updated = await window.sourceApp.moveTimelineAsset(assetId, toIndex);
      if (!isCurrent()) return;
      setProject(updated);
      setNotice("素材順序已保存；對應字幕已依目前疊化秒數同步移動。");
    } catch (reason) {
      if (!isCurrent()) return;
      setError(errorMessage(reason));
    }
  };

  const beginGridDrag = (assetId: string) => {
    if (!project || viewMode !== "GRID") return;
    const originIndex = project.timelineOrder.indexOf(assetId);
    if (originIndex < 0) return;
    draggingAssetIdRef.current = assetId;
    dragOriginIndexRef.current = originIndex;
    dragOrderRef.current = [...project.timelineOrder];
    setDraggingAssetId(assetId);
    setDragTargetAssetId(assetId);
  };

  const moveGridDragOver = (targetAssetId: string) => {
    const sourceAssetId = draggingAssetIdRef.current;
    if (!sourceAssetId || sourceAssetId === targetAssetId) return;
    const nextOrder = [...dragOrderRef.current];
    const sourceIndex = nextOrder.indexOf(sourceAssetId);
    const targetIndex = nextOrder.indexOf(targetAssetId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    nextOrder.splice(sourceIndex, 1);
    nextOrder.splice(targetIndex, 0, sourceAssetId);
    dragOrderRef.current = nextOrder;
    setDragTargetAssetId(targetAssetId);
    setProject((current) => (current ? { ...current, timelineOrder: nextOrder, sortMode: "MANUAL_ORDER" } : current));
  };

  const finishGridDrag = async () => {
    const sourceAssetId = draggingAssetIdRef.current;
    if (!sourceAssetId) return;
    const originIndex = dragOriginIndexRef.current;
    const finalIndex = dragOrderRef.current.indexOf(sourceAssetId);
    draggingAssetIdRef.current = undefined;
    dragOriginIndexRef.current = undefined;
    dragOrderRef.current = [];
    setDraggingAssetId(undefined);
    setDragTargetAssetId(undefined);
    if (originIndex === finalIndex || finalIndex < 0) return;
    setError(undefined);
    try {
      const updated = await window.sourceApp.moveTimelineAsset(sourceAssetId, finalIndex);
      if (!isCurrent()) return;
      setProject(updated);
      setNotice(`已將素材移到第 ${finalIndex + 1} 項；對應字幕已依目前疊化秒數同步移動。`);
    } catch (reason) {
      if (!isCurrent()) return;
      setError(errorMessage(reason));
      try {
        setProject(await window.sourceApp.getProject());
      } catch {
        /* Keep the last visible state if reload also fails. */
      }
    }
  };

  const openExternalDirect = async (asset: SourceAsset) => {
    setExternalOpeningId(asset.id);
    setError(undefined);
    try {
      const result = await window.sourceApp.openExternalMedia(asset.id, "ORIGINAL");
      if (!isCurrent()) return;
      if (result.status === "USE_INTERNAL") {
        setSelectedAsset(asset);
        setError(result.message ?? "外部播放器無法啟動，已改用 App 內建預覽。");
      } else {
        setNotice(
          result.message ??
            `已使用 ${result.playerLabel} 開啟 ${asset.fileName} 的唯讀意圖原檔；實際來源保護仍取決於外部播放器。`,
        );
      }
    } catch (reason) {
      if (!isCurrent()) return;
      setError(errorMessage(reason));
    } finally {
      if (isCurrent()) setExternalOpeningId(undefined);
    }
  };

  const gridHandlersRef = useRef<GridHandlers>(undefined);
  gridHandlersRef.current = {
    sortedAssets,
    moveAsset,
    openExternalDirect,
    beginGridDrag,
    moveGridDragOver,
    finishGridDrag,
  };

  const handleCardMove = useCallback((assetId: string, delta: -1 | 1) => {
    const latest = gridHandlersRef.current;
    if (!latest) return;
    const index = latest.sortedAssets.findIndex((item) => item.id === assetId);
    void latest.moveAsset(assetId, index + delta);
  }, []);
  const handleCardOpenExternalDirect = useCallback((asset: SourceAsset) => {
    void gridHandlersRef.current?.openExternalDirect(asset);
  }, []);
  const handleCardGridDragStart = useCallback((assetId: string) => gridHandlersRef.current?.beginGridDrag(assetId), []);
  const handleCardGridDragEnter = useCallback(
    (assetId: string) => gridHandlersRef.current?.moveGridDragOver(assetId),
    [],
  );
  const handleCardGridDragEnd = useCallback(() => void gridHandlersRef.current?.finishGridDrag(), []);

  return {
    draggingAssetId,
    dragTargetAssetId,
    resetGridDrag,
    moveAsset,
    handleCardMove,
    handleCardOpenExternalDirect,
    handleCardGridDragStart,
    handleCardGridDragEnter,
    handleCardGridDragEnd,
  };
}
