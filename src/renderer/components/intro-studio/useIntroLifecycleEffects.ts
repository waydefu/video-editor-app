import { useEffect } from "react";
import type { useIntroState } from "./useIntroState";
import type { IntroStudioProps } from "./types";
import { userErrorMessage } from "../../user-error";

type FromIntroState = ReturnType<typeof useIntroState>;

/** Menu escape key, progress subscriptions, project mirroring and selected-segment preview loading. */
export function useIntroLifecycleEffects(
  ctx: Pick<IntroStudioProps, "project"> &
    Pick<
      FromIntroState,
      | "manualAssetId"
      | "previewRetry"
      | "projectRef"
      | "proxyFallbackSegmentId"
      | "selected"
      | "selectedAsset"
      | "setAssets"
      | "setBgmPreviewProgress"
      | "setIncludeBgmPreview"
      | "setManualAssetId"
      | "setMoreMenuSegmentId"
      | "setPreview"
      | "setPreviewError"
      | "setProgress"
    >,
) {
  const {
    manualAssetId,
    previewRetry,
    project,
    projectRef,
    proxyFallbackSegmentId,
    selected,
    selectedAsset,
    setAssets,
    setBgmPreviewProgress,
    setIncludeBgmPreview,
    setManualAssetId,
    setMoreMenuSegmentId,
    setPreview,
    setPreviewError,
    setProgress,
  } = ctx;
  useEffect(() => {
    const closeMoreMenu = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreMenuSegmentId(undefined);
    };
    window.addEventListener("keydown", closeMoreMenu);
    return () => window.removeEventListener("keydown", closeMoreMenu);
  }, []);

  useEffect(() => {
    const offIntroProgress = window.sourceApp.onIntroAnalysisProgress(setProgress);
    const offPreviewProgress = window.sourceApp.onSubtitlePreviewProgress(setBgmPreviewProgress);
    void window.sourceApp
      .getUserPreferences()
      .then((preferences) => setIncludeBgmPreview(preferences.renderDefaults.introPreviewIncludeBgm))
      .catch(() => undefined);
    return () => {
      offIntroProgress?.();
      offPreviewProgress?.();
    };
  }, []);

  useEffect(() => {
    projectRef.current = project;
    setAssets(project.sources);
    if (!manualAssetId && project.sources[0]) setManualAssetId(project.sources[0].id);
  }, [project, manualAssetId]);

  useEffect(() => {
    if (!selected || !selectedAsset) {
      setPreview(undefined);
      return;
    }
    let active = true;
    let completed = false;
    const requestedInMs = selected.inMs;
    const requestedOutMs = selected.outMs;
    const useClipProxy = selectedAsset.kind === "VIDEO" && proxyFallbackSegmentId === selected.id;
    setPreview(undefined);
    setPreviewError(undefined);
    void (async () => {
      const ready = await window.sourceApp.ensureMetadata(selected.assetId);
      if (!active) return;
      setAssets((current) => current.map((asset) => (asset.id === ready.id ? ready : asset)));
      if (ready.kind === "IMAGE") {
        const result = await window.sourceApp.ensurePreview(selected.assetId, "IMAGE_PREVIEW");
        if (!active) return;
        completed = true;
        setPreview({ url: result.url, mode: "IMAGE" });
      } else if (useClipProxy) {
        const result = await window.sourceApp.ensureClipPreview(selected.assetId, requestedInMs, requestedOutMs);
        if (!active) return;
        completed = true;
        setPreview({ url: result.url, mode: "CLIP_PROXY" });
      } else {
        completed = true;
        setPreview({
          url: `source-media://asset/${encodeURIComponent(selected.assetId)}?key=${encodeURIComponent(ready.previewCacheKey)}`,
          mode: "ORIGINAL",
        });
      }
    })().catch((reason: unknown) => {
      if (!active || (reason instanceof Error && reason.name === "AbortError")) return;
      setPreviewError(userErrorMessage(reason));
    });
    return () => {
      active = false;
      if (!completed) {
        if (useClipProxy) void window.sourceApp.cancelClipPreview(selected.assetId, requestedInMs, requestedOutMs);
        else if (selectedAsset.kind === "IMAGE") void window.sourceApp.cancelPreview(selected.assetId, "IMAGE_PREVIEW");
      }
    };
  }, [
    selected?.id,
    selected?.assetId,
    selectedAsset?.kind,
    selectedAsset?.previewCacheKey,
    proxyFallbackSegmentId,
    previewRetry,
  ]);
}
