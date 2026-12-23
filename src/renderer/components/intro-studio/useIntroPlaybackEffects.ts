import { useEffect } from "react";
import type { useIntroState } from "./useIntroState";
import type { useIntroPlayback } from "./useIntroPlayback";

type FromIntroState = ReturnType<typeof useIntroState>;
type FromIntroPlayback = ReturnType<typeof useIntroPlayback>;

/** Keeps the preview inside the selected range and syncs insertion SFX / BGM. */
export function useIntroPlaybackEffects(
  ctx: Pick<
    FromIntroState,
    | "imageLoopCycle"
    | "insertionBgmRef"
    | "insertionSfxRef"
    | "loopMode"
    | "preview"
    | "previewPlaying"
    | "previousInsertionBgmRef"
    | "selected"
    | "selectedAsset"
    | "selectedInsertionAudio"
    | "selectedInsertionBgm"
    | "suggestions"
  > &
    Pick<FromIntroPlayback, "advanceIntroPlayback">,
) {
  const {
    advanceIntroPlayback,
    imageLoopCycle,
    insertionBgmRef,
    insertionSfxRef,
    loopMode,
    preview,
    previewPlaying,
    previousInsertionBgmRef,
    selected,
    selectedAsset,
    selectedInsertionAudio,
    selectedInsertionBgm,
    suggestions,
  } = ctx;
  useEffect(() => {
    if (!selected || selectedAsset?.kind !== "IMAGE" || preview?.mode !== "IMAGE" || !previewPlaying) return;
    const timer = setTimeout(() => advanceIntroPlayback(), Math.max(100, selected.outMs - selected.inMs));
    return () => clearTimeout(timer);
  }, [
    selected?.id,
    selected?.inMs,
    selected?.outMs,
    selectedAsset?.kind,
    preview?.url,
    preview?.mode,
    previewPlaying,
    loopMode,
    imageLoopCycle,
    suggestions,
  ]);

  useEffect(() => {
    const sfx = insertionSfxRef.current;
    if (!sfx) return;
    if (!previewPlaying) sfx.pause();
    if (!previewPlaying || !selectedInsertionAudio?.sfxEnabled) return;
    const volume = selected?.insertionAudio?.sfxVolumePercent ?? 70;
    sfx.volume = Math.max(0, Math.min(1, volume / 100));
    sfx.currentTime = 0;
    void sfx.play().catch(() => undefined);
  }, [selected?.id, selectedInsertionAudio?.sfxEnabled, previewPlaying, imageLoopCycle, preview?.url]);

  useEffect(() => {
    const bgm = insertionBgmRef.current;
    if (!bgm) return;
    if (!previewPlaying || !selectedInsertionBgm || !selectedInsertionAudio?.bgmEnabled) {
      bgm.pause();
      return;
    }
    const continuous =
      previousInsertionBgmRef.current === selectedInsertionBgm.id && selectedInsertionAudio.continuousWithPrevious;
    bgm.volume = Math.max(0, Math.min(1, (selected?.insertionAudio?.bgmVolumePercent ?? 28) / 100));
    if (!continuous) {
      try {
        bgm.currentTime = (selectedInsertionAudio.bgmSourcePositionMs ?? selectedInsertionBgm.sourceInMs) / 1000;
      } catch {
        /* metadata is still loading */
      }
    }
    previousInsertionBgmRef.current = selectedInsertionBgm.id;
    void bgm.play().catch(() => undefined);
  }, [
    selected?.id,
    selectedInsertionAudio?.bgmEnabled,
    selectedInsertionAudio?.continuousWithPrevious,
    selectedInsertionBgm?.id,
    previewPlaying,
    preview?.url,
  ]);
}
