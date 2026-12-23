import { useState } from "react";
import type { InsertionAudioPlan, PhotoSoundState } from "../../shared/domain";
import { photoSoundWarning, usesPhotoSound } from "../../shared/insertion-audio-plan";
import { soundsChanged, usePhotoSound, useSoundUrls } from "../film/sound-urls";
import { userErrorMessage } from "../user-error";

/** A longer sound is usually music picked by mistake; it plays on over the clips after the photo. */
const LONG_SOUND_MS = 10_000;

function describe(sound: PhotoSoundState): string {
  if (sound.kind === "NONE") return "找不到音效檔，照片現在沒有拍照聲。";
  if (sound.kind === "CHOSEN") return `現在用：${sound.name}`;
  return sound.choiceLost ? "你選的音檔不見了，先用原本的相機快門聲。" : "現在用：原本的相機快門聲";
}

/** Says which sound photos play, plays it, and lets the user choose another file or go back to the original. */
export function PhotoSoundPicker() {
  const sound = usePhotoSound();
  const urls = useSoundUrls();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const change = async (action: () => Promise<PhotoSoundState | null>) => {
    setBusy(true);
    setError(undefined);
    try {
      if (await action()) soundsChanged();
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="photo-sound-picker" role="group" aria-label="拍照音效檔">
      {sound && <small>{describe(sound)}</small>}
      <small>所有照片共用同一個音效，換了就全部套用。</small>
      {sound?.kind !== "NONE" && (
        <audio
          className="insertion-sfx-audition"
          aria-label="試聽拍照音效"
          controls
          preload="metadata"
          src={urls.photo}
        >
          <track kind="captions" />
        </audio>
      )}
      <div className="photo-sound-picker__actions">
        <button
          className="btn btn--secondary btn--sm"
          type="button"
          disabled={busy}
          onClick={() => void change(() => window.sourceApp.choosePhotoSound())}
        >
          {busy ? "處理中…" : "選擇音效檔…"}
        </button>
        {sound?.kind === "CHOSEN" && (
          <button
            className="btn btn--secondary btn--sm"
            type="button"
            disabled={busy || !sound.defaultAvailable}
            onClick={() => void change(() => window.sourceApp.useDefaultPhotoSound())}
          >
            改回原本的快門聲
          </button>
        )}
      </div>
      {sound?.kind === "CHOSEN" && !sound.defaultAvailable && <small>這台電腦沒有原本的快門聲檔，所以不能改回。</small>}
      {(sound?.durationMs ?? 0) > LONG_SOUND_MS && (
        <small>這個音效長 {Math.round(sound!.durationMs! / 1000)} 秒，照片結束後還會繼續播，會蓋到後面的片段。</small>
      )}
      {error && (
        <small className="inline-error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}

/** Before an export: says that its photos will not have the chosen sound, and lets the user fix it on the spot. */
export function PhotoSoundMissingNotice({ plan }: { plan(): Pick<InsertionAudioPlan, "sfxEvents"> | undefined }) {
  const sound = usePhotoSound();
  const warning = sound && photoSoundWarning(sound);
  if (!warning) return null;
  const audio = plan();
  if (!audio || !usesPhotoSound(audio)) return null;
  return (
    <div className="notice warning" role="alert">
      <p>{warning}可以照樣輸出，或先選一個音效檔。</p>
      <PhotoSoundPicker />
    </div>
  );
}
