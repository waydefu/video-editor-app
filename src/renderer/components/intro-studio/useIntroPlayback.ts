import type { useIntroState } from "./useIntroState";
import type { IntroStudioProps } from "./types";
import { userErrorMessage } from "../../user-error";

type FromIntroState = ReturnType<typeof useIntroState>;

/** Segment-to-segment playback, BGM synchronized preview and play toggle. */
export function useIntroPlayback(
  ctx: Pick<IntroStudioProps, "project"> &
    Pick<
      FromIntroState,
      | "advancingRef"
      | "bgmPreviewRef"
      | "loopMode"
      | "preview"
      | "previewPlaying"
      | "selected"
      | "selectedAsset"
      | "setBgmPreview"
      | "setBgmPreviewProgress"
      | "setBuildingBgmPreview"
      | "setError"
      | "setImageLoopCycle"
      | "setIncludeBgmPreview"
      | "setNotice"
      | "setPreviewCurrentMs"
      | "setPreviewHistoryRevision"
      | "setPreviewPlaying"
      | "setSelectedId"
      | "suggestions"
      | "videoRef"
    >,
) {
  const {
    advancingRef,
    bgmPreviewRef,
    loopMode,
    preview,
    previewPlaying,
    project,
    selected,
    selectedAsset,
    setBgmPreview,
    setBgmPreviewProgress,
    setBuildingBgmPreview,
    setError,
    setImageLoopCycle,
    setIncludeBgmPreview,
    setNotice,
    setPreviewCurrentMs,
    setPreviewHistoryRevision,
    setPreviewPlaying,
    setSelectedId,
    suggestions,
    videoRef,
  } = ctx;
  const advanceIntroPlayback = () => {
    if (!selected || advancingRef.current) return;
    advancingRef.current = true;
    if (loopMode === "SINGLE" || suggestions.length <= 1) {
      const player = videoRef.current;
      if (player && preview) {
        player.currentTime = preview.mode === "ORIGINAL" ? selected.inMs / 1000 : 0;
        void player.play().catch(() => undefined);
      }
      setPreviewCurrentMs(selected.inMs);
      setImageLoopCycle((value) => value + 1);
    } else {
      const index = suggestions.findIndex((item) => item.id === selected.id);
      const next = suggestions[(Math.max(0, index) + 1) % suggestions.length];
      setSelectedId(next.id);
      setPreviewCurrentMs(next.inMs);
    }
    setTimeout(() => {
      advancingRef.current = false;
    }, 120);
  };

  const keepWithinSelected = () => {
    const player = videoRef.current;
    if (!player || !selected || !preview) return;
    const sourceTimeMs =
      preview.mode === "ORIGINAL" ? player.currentTime * 1000 : selected.inMs + player.currentTime * 1000;
    if (sourceTimeMs < selected.inMs || sourceTimeMs >= selected.outMs - 20) {
      if (previewPlaying) advanceIntroPlayback();
    }
  };

  const buildBgmSynchronizedPreview = async (enabled = true) => {
    setIncludeBgmPreview(enabled);
    void window.sourceApp
      .updateUserPreferences({ renderDefaults: { introPreviewIncludeBgm: enabled } })
      .catch(() => undefined);
    if (!enabled) {
      bgmPreviewRef.current?.pause();
      return;
    }
    if (!suggestions.length) {
      setError("片頭目前沒有片段，無法建立配樂同步預覽。");
      return;
    }
    if (!project.bgmTracks.some((track) => track.resolutionStatus !== "NEEDS_LOCAL_FILE" && track.sourcePath)) {
      setError("尚未加入可用的本機 MP3；請先到配樂頁加入或指定授權音檔。");
      setIncludeBgmPreview(false);
      return;
    }
    setBuildingBgmPreview(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await window.sourceApp.buildSubtitleIntroPreview(true);
      setBgmPreview(result);
      setPreviewHistoryRevision((value) => value + 1);
      setNotice(
        `已${result.cacheStatus === "HIT" ? "載入" : "建立"} 480P 配樂同步預覽；素材原音 ${project.sourceAudioVolumePercent ?? 100}%，各首 MP3 依配樂頁時間與音量設定播放。`,
      );
      window.setTimeout(() => {
        const player = bgmPreviewRef.current;
        if (player) void player.play().catch(() => undefined);
      }, 0);
    } catch (reason) {
      setError(userErrorMessage(reason));
      setIncludeBgmPreview(false);
    } finally {
      setBuildingBgmPreview(false);
      setBgmPreviewProgress(undefined);
    }
  };

  const toggleIntroPlayback = () => {
    if (selectedAsset?.kind === "IMAGE") {
      setPreviewPlaying((current) => !current);
      setImageLoopCycle((value) => value + 1);
      return;
    }
    const player = videoRef.current;
    if (!player) return;
    if (player.paused) void player.play();
    else player.pause();
  };

  return { advanceIntroPlayback, keepWithinSelected, buildBgmSynchronizedPreview, toggleIntroPlayback };
}
