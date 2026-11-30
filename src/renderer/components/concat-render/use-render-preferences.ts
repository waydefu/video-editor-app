import { useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import type {
  AudioProcessingOptions,
  AudioProtectionOptions,
  BgmScopeSelection,
  PostSuccessPowerPreference,
  SubtitleBurnInOptions,
} from "../../../shared/domain";
import { DEFAULT_SUBTITLE_STYLE_PROFILE } from "./constants";

/**
 * User edits that are also remembered as the next default. Any edit flips `preferencesTouchedRef`,
 * which stops the late-arriving initial preference load from overwriting what the user just changed.
 */
export function useRenderPreferenceActions({
  setError,
  isIntro,
  confirmedSubtitleCount,
  subtitlesNeedReview,
  subtitleBurnIn,
  setSubtitleBurnIn,
  audioProtection,
  setAudioProtection,
  setAudioProcessing,
  postSuccessPower,
  setPostSuccessPower,
  bgmScopes,
  setBgmScopes,
}: {
  setError: Dispatch<SetStateAction<string | undefined>>;
  isIntro: boolean;
  confirmedSubtitleCount: number;
  subtitlesNeedReview: boolean;
  subtitleBurnIn: SubtitleBurnInOptions;
  setSubtitleBurnIn: Dispatch<SetStateAction<SubtitleBurnInOptions>>;
  audioProtection: AudioProtectionOptions;
  setAudioProtection: Dispatch<SetStateAction<AudioProtectionOptions>>;
  setAudioProcessing: Dispatch<SetStateAction<AudioProcessingOptions>>;
  postSuccessPower: PostSuccessPowerPreference;
  setPostSuccessPower: Dispatch<SetStateAction<PostSuccessPowerPreference>>;
  bgmScopes: BgmScopeSelection;
  setBgmScopes: Dispatch<SetStateAction<BgmScopeSelection>>;
}) {
  const preferencesTouchedRef = useRef(false);

  const rememberRenderDefaults = (
    update: Parameters<typeof window.sourceApp.updateUserPreferences>[0]["renderDefaults"],
  ) => {
    preferencesTouchedRef.current = true;
    void window.sourceApp
      .updateUserPreferences({ renderDefaults: update })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  const updateSubtitleBurnIn = (next: SubtitleBurnInOptions) => {
    preferencesTouchedRef.current = true;
    setSubtitleBurnIn(next);
    void window.sourceApp
      .updateUserPreferences({ subtitleBurnInDefaults: next })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  // The checkbox must always remain usable for turning permanent subtitle burn-in
  // off.  Validation is only required when enabling it; this avoids a disabled
  // control trapping a previously saved "enabled" preference.
  const toggleSubtitleBurnIn = (enabled: boolean) => {
    if (enabled && (!confirmedSubtitleCount || subtitlesNeedReview)) {
      setError(
        !confirmedSubtitleCount
          ? `尚無已確認${isIntro ? "片頭" : "正片"}字幕；請先到「CC 字幕」確認並保存。`
          : `${isIntro ? "片頭" : "正片"}順序或 IN／OUT 已變更；請先重新複核並保存字幕。\n若只是不嵌入字幕，可直接取消勾選。`,
      );
      return;
    }
    setError(undefined);
    updateSubtitleBurnIn({ ...subtitleBurnIn, enabled });
  };

  const patchSubtitleTrack = (index: number, patch: Partial<SubtitleBurnInOptions["tracks"][number]>) => {
    const tracks = subtitleBurnIn.tracks.map((track, current) => (current === index ? { ...track, ...patch } : track));
    updateSubtitleBurnIn({ ...subtitleBurnIn, tracks });
  };

  const updateAudioProtection = (patch: Partial<AudioProtectionOptions>) => {
    const next = { ...audioProtection, ...patch };
    setAudioProtection(next);
    rememberRenderDefaults({ audioProtection: next });
  };
  const updateAudioProcessing = (next: AudioProcessingOptions) => {
    setAudioProcessing(next);
    rememberRenderDefaults({ audioProcessing: next });
  };

  const updatePostSuccessPower = (patch: Partial<PostSuccessPowerPreference>) => {
    const next = { ...postSuccessPower, ...patch };
    setPostSuccessPower(next);
    rememberRenderDefaults({ postSuccessPower: next });
  };

  const updateBgmScopes = (patch: Partial<BgmScopeSelection>) => {
    const next = { ...bgmScopes, ...patch };
    setBgmScopes(next);
    rememberRenderDefaults({ mainBgmScopes: next });
  };

  const subtitleFontSizeFor = (index: number) =>
    index === 0
      ? (subtitleBurnIn.styleProfile?.fontSizePx ?? DEFAULT_SUBTITLE_STYLE_PROFILE.fontSizePx)
      : (subtitleBurnIn.tracks[index]?.fontSize1080p ?? 24);

  // Called on blur/Enter only: clamp the typed draft, show the clamped value, and commit it if it changed.
  const commitSubtitleFontSize = (index: number, input: HTMLInputElement) => {
    const [min, max] = index === 0 ? [16, 72] : [24, 96];
    const clamped = Math.max(min, Math.min(max, Math.round(Number(input.value)) || min));
    input.value = String(clamped);
    if (clamped === subtitleFontSizeFor(index)) return;
    if (index === 0) updatePrimarySubtitlePreviewSize(clamped);
    else patchSubtitleTrack(index, { fontSize1080p: clamped });
  };

  const updatePrimarySubtitlePreviewSize = (fontSizePx: number) => {
    const styleProfile = {
      ...(subtitleBurnIn.styleProfile ?? DEFAULT_SUBTITLE_STYLE_PROFILE),
      fontSizePx: Math.max(16, Math.min(72, fontSizePx || 16)),
    };
    const next = { ...subtitleBurnIn, styleProfile };
    preferencesTouchedRef.current = true;
    setSubtitleBurnIn(next);
    void window.sourceApp
      .updateUserPreferences({
        subtitleBurnInDefaults: next,
        subtitlePreviewStyle: styleProfile,
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  return {
    preferencesTouchedRef,
    rememberRenderDefaults,
    toggleSubtitleBurnIn,
    patchSubtitleTrack,
    updateSubtitleBurnIn,
    updateAudioProtection,
    updateAudioProcessing,
    updatePostSuccessPower,
    updateBgmScopes,
    subtitleFontSizeFor,
    commitSubtitleFontSize,
  };
}
