import { useSyncExternalStore } from "react";

/** One frame of one source, shown instead of the film while a trim handle is dragged. */
export interface FilmPeek {
  assetId: string;
  sourceMs: number;
}

interface FilmState {
  timeMs: number;
  playing: boolean;
  peek?: FilmPeek;
}

/**
 * Position in the finished film, shared by the viewer, the timeline and the cards. It lives outside React state:
 * it changes on every frame, and only the parts that show it should redraw.
 */
export class FilmClock {
  private state: FilmState = { timeMs: 0, playing: false };
  private readonly listeners = new Set<() => void>();

  readonly get = (): FilmState => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(next: Partial<FilmState>): void {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }

  /** Playback moved on; anything the user is looking at stays as it is. */
  advance(timeMs: number): void {
    this.set({ timeMs });
  }
  seek(timeMs: number): void {
    this.set({ timeMs: Math.max(0, timeMs), peek: undefined });
  }
  play(): void {
    this.set({ playing: true, peek: undefined });
  }
  pause(): void {
    if (this.state.playing) this.set({ playing: false });
  }
  /** At the end of the film, play starts over. */
  toggle(filmEndMs: number): void {
    if (this.state.playing) return this.pause();
    if (this.state.timeMs >= filmEndMs - 100) this.seek(0);
    this.play();
  }
  showFrame(peek: FilmPeek): void {
    this.set({ playing: false, peek });
  }
}

/** Re-renders only when the selected value changes, so select primitives or stable references. */
export function useFilm<T>(clock: FilmClock, select: (state: FilmState) => T): T {
  return useSyncExternalStore(clock.subscribe, () => select(clock.get()));
}
