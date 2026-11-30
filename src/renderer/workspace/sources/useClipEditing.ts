import { useEffect, useState, type RefObject } from "react";
import type { PreviewRange, ProjectManifest, SourceAsset } from "../../../shared/domain";
import { normalizeAudioTrackGates } from "../../../shared/insertion-audio-plan";
import { userErrorMessage } from "../../user-error";

interface Options {
  asset: SourceAsset;
  /** The viewer's <video>; seeked when the IN/OUT handles move. */
  videoRef: RefObject<HTMLVideoElement | null>;
  onAssetUpdated(asset: SourceAsset): void;
  onProjectUpdated(project: ProjectManifest): void;
}

export const GATE_LABELS = { original: "原音", voice: "配音", bgm: "BGM", sfx: "SFX" } as const;
export type GateKey = keyof typeof GATE_LABELS;

function rangeOf(asset: SourceAsset): PreviewRange | undefined {
  const durationMs = asset.mediaInfo?.durationMs;
  return durationMs ? (asset.previewRange ?? { inMs: 0, outMs: durationMs }) : undefined;
}

/**
 * Editing state and handlers of the selected clip. These are the handlers that used to live inside
 * AssetCard (same IPC calls, same notices); the inspector and the viewer share one instance.
 */
export function useClipEditing({ asset, videoRef, onAssetUpdated, onProjectUpdated }: Options) {
  const [range, setRange] = useState<PreviewRange | undefined>(() => rangeOf(asset));
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [imageDurationBusy, setImageDurationBusy] = useState(false);
  const [photoSoundBusy, setPhotoSoundBusy] = useState(false);
  const [dubBusy, setDubBusy] = useState(false);
  const [photoAnalysisEnabled, setPhotoAnalysisEnabled] = useState(true);

  useEffect(() => {
    setNotice(undefined);
    setError(undefined);
  }, [asset.id]);

  useEffect(() => {
    setRange(rangeOf(asset));
  }, [asset.id, asset.mediaInfo?.durationMs, asset.previewRange?.inMs, asset.previewRange?.outMs]);

  const updateRange = (next: PreviewRange, changed: "IN" | "OUT") => {
    setRange(next);
    const player = videoRef.current;
    if (player) player.currentTime = (changed === "IN" ? next.inMs : Math.max(next.inMs, next.outMs - 500)) / 1000;
  };

  const commitRange = async (next: PreviewRange) => {
    try {
      const result = await window.sourceApp.setPreviewRange(asset.id, next);
      onAssetUpdated(result.asset);
      onProjectUpdated(result.project);
      const adjustments = [
        result.adjustedVolumeSegmentCount ? `${result.adjustedVolumeSegmentCount} 個音量區段` : undefined,
        result.adjustedMainExclusionRangeCount ? `${result.adjustedMainExclusionRangeCount} 個正片排除區段` : undefined,
        result.adjustedZoomSegmentCount ? `${result.adjustedZoomSegmentCount} 個局部放大區段` : undefined,
      ].filter(Boolean);
      setNotice(adjustments.length ? `IN／OUT 已更新，並安全裁切或移除 ${adjustments.join("及")}。` : undefined);
    } catch (reason) {
      setError(userErrorMessage(reason));
    }
  };

  const changeImageDuration = async (durationMs: number) => {
    setImageDurationBusy(true);
    setError(undefined);
    try {
      const result = await window.sourceApp.setImageDuration(asset.id, durationMs);
      onProjectUpdated(result.project);
      setNotice(`照片顯示時間已設為 ${result.asset.imageDurationMs! / 1000} 秒；來源檔未修改。`);
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setImageDurationBusy(false);
    }
  };

  const changePhotoSound = async (enabled: boolean) => {
    setPhotoSoundBusy(true);
    setError(undefined);
    try {
      onProjectUpdated(await window.sourceApp.setPhotoSoundEnabled(asset.id, enabled));
      setNotice(enabled ? "已啟用沙丘前案相機快門音效；輸出時於照片出現點播放。" : "已關閉這張照片的相機快門音效。");
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setPhotoSoundBusy(false);
    }
  };

  const changeDubWithBgm = async (enabled: boolean) => {
    setDubBusy(true);
    setError(undefined);
    try {
      onProjectUpdated(await window.sourceApp.setDubWithBgm(asset.id, enabled));
      setNotice(
        enabled
          ? "已啟用無聲配音；轉出時自動鋪上第一首配樂（沿用該配樂音量設定）。"
          : "已關閉這支影片的無聲配音；轉出時該片段保持無聲。",
      );
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setDubBusy(false);
    }
  };

  const mainAudioGates = normalizeAudioTrackGates(asset.mainAudioGates);
  const saveMainAudioGate = async (key: GateKey, enabled: boolean) => {
    try {
      onProjectUpdated(await window.sourceApp.setMainAudioGates(asset.id, { ...mainAudioGates, [key]: enabled }));
      setNotice(`${GATE_LABELS[key]}已${enabled ? "開啟" : "關閉"}；片段長度與字幕時間不變。`);
    } catch (reason) {
      setError(userErrorMessage(reason));
    }
  };

  return {
    range,
    updateRange,
    commitRange,
    notice,
    error,
    mainAudioGates,
    saveMainAudioGate,
    imageDurationBusy,
    changeImageDuration,
    photoSoundBusy,
    changePhotoSound,
    dubBusy,
    changeDubWithBgm,
    photoAnalysisEnabled,
    setPhotoAnalysisEnabled,
  };
}

export type ClipEditing = ReturnType<typeof useClipEditing>;
