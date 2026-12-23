import { useRef, useState } from "react";
import { MAX_PHOTO_SOUND_DELAY_MS, type InsertionAudioPlan, type PhotoSoundState } from "../../shared/domain";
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

export interface PhotoSoundDelay {
  valueMs?: number;
  save(delayMs: number): Promise<unknown>;
}

/** Saved when the handle is let go, not on every step: each save writes the project and adds an undo step. */
function PhotoSoundDelayField({ delay, onError }: { delay: PhotoSoundDelay; onError(message?: string): void }) {
  const stored = delay.valueMs ?? 0;
  const [draft, setDraft] = useState<number>();
  const saving = useRef<number>(undefined);
  const shown = draft ?? stored;

  const commit = async () => {
    if (draft === undefined || draft === saving.current) return;
    // While another value is being saved, `stored` is about to change.
    if (saving.current !== undefined || draft !== stored) {
      saving.current = draft;
      onError(undefined);
      try {
        await delay.save(draft);
      } catch (reason) {
        onError(userErrorMessage(reason));
      } finally {
        if (saving.current === draft) saving.current = undefined;
      }
    }
    // From here the stored value counts, also when the save changed nothing.
    setDraft((current) => (current === draft ? undefined : current));
  };

  return (
    <label className="photo-sound-picker__delay">
      <span>拍照音效延後 {(shown / 1000).toFixed(2)} 秒</span>
      <input
        type="range"
        aria-label="拍照音效延後"
        aria-valuetext={`${(shown / 1000).toFixed(2)} 秒`}
        min={0}
        max={MAX_PHOTO_SOUND_DELAY_MS / 1000}
        step={0.05}
        value={shown / 1000}
        onChange={(event) => setDraft(Math.round(Number(event.target.value) * 1000))}
        onPointerUp={() => void commit()}
        onKeyUp={() => void commit()}
        onBlur={() => void commit()}
      />
      <small>從照片開始出現算起，所有照片共用；播放影片就能聽到效果，上面的試聽只播原本的音檔。</small>
    </label>
  );
}

/** Says which sound photos play, plays it, and lets the user choose another file or go back to the original. */
export function PhotoSoundPicker({ delay }: { delay?: PhotoSoundDelay }) {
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
      {delay && <PhotoSoundDelayField delay={delay} onError={setError} />}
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
