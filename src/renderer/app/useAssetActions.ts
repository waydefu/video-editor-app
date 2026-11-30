import { useCallback, useState } from "react";
import type { PlacementRequest, ProjectManifest, SourceAsset } from "../../shared/domain";
import { errorMessage } from "./types";
import type { ProjectStore } from "./useProjectStore";
import type { ProjectViews } from "./useProjectViews";

interface AssetActionsOptions {
  store: ProjectStore;
  views: Pick<
    ProjectViews,
    "setSelectedAsset" | "setConfirmRemoveAsset" | "setLastRemovedMainId" | "setPlacementQueue"
  >;
  setNotice(value: string | undefined): void;
  setError(value: string | undefined): void;
}

/** Project mutations a card, modal or list row triggers: asset update, placement, remove / restore from Main. */
export function useAssetActions({ store, views, setNotice, setError }: AssetActionsOptions) {
  const { renderEpoch, isCurrent, setProject } = store;
  const { setSelectedAsset, setConfirmRemoveAsset, setLastRemovedMainId, setPlacementQueue } = views;
  const [removeBusy, setRemoveBusy] = useState(false);

  const updateAsset = useCallback(
    (updated: SourceAsset) => {
      if (!isCurrent()) return;
      setProject((current) =>
        current
          ? { ...current, sources: current.sources.map((asset) => (asset.id === updated.id ? updated : asset)) }
          : current,
      );
      setSelectedAsset((current) => (current?.id === updated.id ? updated : current));
    },
    [renderEpoch, setProject],
  );
  const replaceProject = useCallback((updated: ProjectManifest) => setProject(structuredClone(updated)), [setProject]);

  const decidePlacement = async (assetId: string, placement: PlacementRequest) => {
    const updated = await window.sourceApp.placeAsset(assetId, placement);
    if (!isCurrent()) return;
    setProject(updated);
    setPlacementQueue((current) => current.filter((id) => id !== assetId));
    if (placement.action !== "PENDING") setNotice("素材已插入指定位置；後方字幕順序與時間已依疊化設定同步重算。");
  };

  const removeAsset = async (asset: SourceAsset) => {
    setRemoveBusy(true);
    try {
      const updated = await window.sourceApp.removeMainAsset(asset.id);
      if (!isCurrent()) return;
      setProject(updated);
      setLastRemovedMainId(asset.id);
      setNotice(`已從正片移除 ${asset.fileName}；來源檔、proxy 與 Intro 引用仍保留。`);
      setConfirmRemoveAsset(undefined);
    } catch (reason) {
      if (!isCurrent()) return;
      setError(errorMessage(reason));
    } finally {
      if (isCurrent()) setRemoveBusy(false);
    }
  };

  const restoreMainAsset = async (assetId: string) => {
    try {
      const updated = await window.sourceApp.restoreMainAsset(assetId);
      if (!isCurrent()) return;
      setProject(updated);
      setLastRemovedMainId(undefined);
      const asset = updated.sources.find((item) => item.id === assetId);
      setNotice(`已恢復 ${asset?.fileName ?? "素材"} 到原本的正片位置與設定。`);
    } catch (reason) {
      if (!isCurrent()) return;
      setError(errorMessage(reason));
    }
  };

  return { removeBusy, setRemoveBusy, updateAsset, replaceProject, decidePlacement, removeAsset, restoreMainAsset };
}
