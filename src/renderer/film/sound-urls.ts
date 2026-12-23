import { useEffect, useState, useSyncExternalStore } from "react";
import { PHOTO_SOUND_PREVIEW_URL, type PhotoSoundState } from "../../shared/domain";

let version = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** A player keeps what it loaded, or failed to load, from an address, so changed or found files get a new one. */
export function soundsChanged(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** Goes up whenever a sound file was found again or another one was chosen. */
export function useSoundsVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

/** Which sound photos play now; undefined until the answer is there. */
export function usePhotoSound(): PhotoSoundState | undefined {
  const current = useSoundsVersion();
  const [state, setState] = useState<PhotoSoundState>();
  useEffect(() => {
    let active = true;
    void window.sourceApp
      ?.getPhotoSoundState?.()
      ?.then((next) => active && setState(next))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [current]);
  return state;
}

/** Addresses of the project's music and of the camera sound. */
export function useSoundUrls(): { photo: string; bgm(trackId: string): string } {
  const current = useSoundsVersion();
  const suffix = current ? `?v=${current}` : "";
  return {
    photo: PHOTO_SOUND_PREVIEW_URL + suffix,
    bgm: (trackId) => `preview-media://bgm/${encodeURIComponent(trackId)}${suffix}`,
  };
}
