import { useEffect, useRef } from "react";
import type { BgmTrack, SubtitlePreviewResult } from "../../../shared/domain";
import type { useIntroState } from "./useIntroState";
import type { IntroStudioProps } from "./types";
import { userErrorMessage } from "../../user-error";

type FromIntroState = ReturnType<typeof useIntroState>;

/** The main process builds one preview at a time and keeps going after the page closes, so a reopened page waits for it. */
let pendingBgmBuild: Promise<SubtitlePreviewResult> | undefined;

const isUsableBgm = (track: BgmTrack) => track.resolutionStatus !== "NEEDS_LOCAL_FILE" && Boolean(track.sourcePath);

/** Segment-to-segment playback, BGM synchronized preview and play toggle. */
export function useIntroPlayback(
  ctx: Pick<IntroStudioProps, "project"> &
    Pick<
      FromIntroState,
      | "advancingRef"
      | "bgmPreviewRef"
      | "busyRef"
      | "captureOperation"
      | "introLimitExceeded"
      | "loopMode"
      | "preview"
      | "previewPlaying"
      | "projectRef"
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
    busyRef,
    captureOperation,
    introLimitExceeded,
    loopMode,
    preview,
    previewPlaying,
    project,
    projectRef,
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
  const bgmPreviewRequestedRef = useRef(false);
  const introLimitExceededRef = useRef(introLimitExceeded);
  introLimitExceededRef.current = introLimitExceeded;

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

  const saveBgmPreference = (enabled: boolean) =>
    void window.sourceApp
      .updateUserPreferences({ renderDefaults: { introPreviewIncludeBgm: enabled } })
      .catch(() => undefined);

  /** Untick the box, and keep the saved choice equal to what it now shows. */
  const refuseBgmPreview = (message: string) => {
    setError(message);
    setIncludeBgmPreview(false);
    saveBgmPreference(false);
  };

  /** `restoring` is the automatic load when the page opens: it must not start playing sound by itself. */
  const loadBgmPreview = async (restoring: boolean) => {
    const isCurrent = captureOperation();
    bgmPreviewRequestedRef.current = true;
    setIncludeBgmPreview(true);
    setBuildingBgmPreview(true);
    try {
      if (pendingBgmBuild) {
        // A cancelled build stays cancelled; any other failure belongs to the previous visit, so try again.
        const cancelled = await pendingBgmBuild.then(
          () => false,
          (reason) => userErrorMessage(reason).includes("已取消"),
        );
        if (!isCurrent()) return;
        if (cancelled) {
          setIncludeBgmPreview(false);
          return;
        }
      }
      pendingBgmBuild = window.sourceApp.buildSubtitleIntroPreview(true).finally(() => {
        pendingBgmBuild = undefined;
      });
      const result = await pendingBgmBuild;
      if (!isCurrent()) return;
      setBgmPreview(result);
      setPreviewHistoryRevision((value) => value + 1);
      if (restoring) return;
      setNotice(
        `已${result.cacheStatus === "HIT" ? "載入" : "建立"} 480P 配樂同步預覽；素材原音 ${project.sourceAudioVolumePercent ?? 100}%，各首 MP3 依配樂頁時間與音量設定播放。`,
      );
      window.setTimeout(() => {
        const player = bgmPreviewRef.current;
        if (player) void player.play().catch(() => undefined);
      }, 0);
    } catch (reason) {
      if (!isCurrent()) return;
      if (restoring) {
        // The user did not ask for this build just now (an edit may even have interrupted it): keep their saved choice.
        setError(userErrorMessage(reason));
        setIncludeBgmPreview(false);
      } else refuseBgmPreview(userErrorMessage(reason));
    } finally {
      if (isCurrent()) {
        setBuildingBgmPreview(false);
        setBgmPreviewProgress(undefined);
      }
    }
  };

  const buildBgmSynchronizedPreview = async (enabled = true) => {
    bgmPreviewRequestedRef.current = true;
    if (!enabled) {
      setIncludeBgmPreview(false);
      saveBgmPreference(false);
      bgmPreviewRef.current?.pause();
      return;
    }
    if (!suggestions.length) {
      refuseBgmPreview("片頭目前沒有片段，無法建立配樂同步預覽。");
      return;
    }
    if (!project.bgmTracks.some(isUsableBgm)) {
      refuseBgmPreview("尚未加入可用的本機 MP3；請先到配樂頁加入或指定授權音檔。");
      return;
    }
    saveBgmPreference(true);
    setError(undefined);
    setNotice(undefined);
    await loadBgmPreview(false);
  };

  // Restore the saved choice once per page open. The box is only ticked together with a real build, so a project
  // that cannot have the preview (no segments, over the limits, or any track without a local file) leaves it off and
  // keeps the choice.
  useEffect(() => {
    const isCurrent = captureOperation();
    void window.sourceApp
      .getUserPreferences()
      .then((preferences) => {
        if (!isCurrent() || bgmPreviewRequestedRef.current || busyRef.current) return;
        if (!preferences.renderDefaults.introPreviewIncludeBgm) return;
        const { bgmTracks, introSegments } = projectRef.current;
        if (!introSegments.length || !bgmTracks.length || !bgmTracks.every(isUsableBgm)) return;
        if (introLimitExceededRef.current) return;
        return loadBgmPreview(true);
      })
      .catch(() => undefined);
  }, []);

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
