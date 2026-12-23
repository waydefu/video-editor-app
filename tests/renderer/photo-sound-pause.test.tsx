// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useIntroPlaybackEffects } from "../../src/renderer/components/intro-studio/useIntroPlaybackEffects";
import { FilmClock } from "../../src/renderer/film/film-clock";
import { FilmStage, type FilmStageProps } from "../../src/renderer/film/FilmStage";

const paused: HTMLMediaElement[] = [];
beforeEach(() => {
  paused.length = 0;
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    paused.push(this);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "sourceApp");
});

const project = {
  sources: [{ id: "photo", kind: "IMAGE", fileName: "photo.jpg" }],
  ...{
    mediaInsertions: [],
    introSegments: [],
    introSegmentMaxDurationMs: 8_000,
    bgmTracks: [],
    subtitleCues: [],
    timelineOrder: [],
    clips: [],
  },
  ...{ timelineTransitionSeconds: 0.3, mainStartCue: { enabled: false } },
};
async function showFilm(changes: object = {}) {
  Object.defineProperty(window, "sourceApp", {
    configurable: true,
    value: { getUserPreferences: async () => ({}), ensurePreview: async () => ({ url: "preview-media://x" }) },
  });
  const clip = (key: string, startMs: number) => ({ key, sourceId: key, startMs, endMs: startMs + 3_000, inMs: 0 });
  const clock = new FilmClock();
  const props = (more: object) =>
    ({
      clock,
      clips: [clip("photo", 0), clip("text", 3_000)].map((item, index) =>
        index ? { ...item, textLines: ["x"] } : item,
      ),
      film: { totalMs: 6_000, bgm: [], cues: [] },
      project: { ...project, ...more },
    }) as unknown as FilmStageProps;
  const { container } = render(<FilmStage {...props(changes)} />);
  await act(async () => undefined);
  const sound = [...container.querySelectorAll("audio")].at(-1)!;
  const plays = () => vi.mocked(HTMLMediaElement.prototype.play).mock.contexts.filter((item) => item === sound).length;
  return { clock, sound, plays };
}

it("stops the photo sound when the film is paused, but not when the next clip starts", async () => {
  const { clock, sound } = await showFilm();
  await act(async () => clock.play());
  expect(vi.mocked(HTMLMediaElement.prototype.play).mock.contexts).toContain(sound);
  paused.length = 0;
  await act(async () => clock.advance(3_500));
  expect(paused).not.toContain(sound);
  await act(async () => clock.pause());
  expect(paused).toContain(sound);
});

it("waits the chosen delay on the film clock, also across a pause", async () => {
  const { clock, plays } = await showFilm({ photoSoundDelayMs: 1_000 });
  await act(async () => clock.play());
  await act(async () => clock.advance(700));
  expect(plays()).toBe(0);
  await act(async () => clock.pause());
  await act(async () => clock.play());
  expect(plays()).toBe(0);
  await act(async () => clock.advance(1_050));
  expect(plays()).toBe(1);
  await act(async () => clock.advance(1_500));
  expect(plays()).toBe(1);
});

it("does not play a photo sound whose SFX track is off, like the export", async () => {
  const gates = { original: true, voice: true, bgm: true, sfx: false };
  const { clock, plays } = await showFilm({ sources: [{ ...project.sources[0], mainAudioGates: gates }] });
  await act(async () => clock.play());
  expect(plays()).toBe(0);
});

it("waits the chosen delay in the intro preview, and not at all once it is paused", () => {
  vi.useFakeTimers();
  try {
    const sound = document.createElement("audio");
    const context = (previewPlaying: boolean) =>
      ({
        ...{ previewPlaying, imageLoopCycle: 0, loopMode: "OFF", suggestions: [], advanceIntroPlayback: vi.fn() },
        ...{ insertionSfxRef: { current: sound }, insertionBgmRef: { current: null } },
        ...{ previousInsertionBgmRef: { current: undefined }, selected: { id: "s", inMs: 0, outMs: 3_000 } },
        ...{ selectedAsset: { id: "a", kind: "IMAGE" } },
        selectedInsertionAudio: { sfxEnabled: true, sfxDelayMs: 400 },
      }) as unknown as Parameters<typeof useIntroPlaybackEffects>[0];
    const { rerender } = renderHook((playing: boolean) => useIntroPlaybackEffects(context(playing)), {
      initialProps: true,
    });
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    vi.advanceTimersByTime(300);
    rerender(false);
    vi.advanceTimersByTime(1_000);
    expect(play).not.toHaveBeenCalled();
    rerender(true);
    vi.advanceTimersByTime(400);
    expect(play).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("stops the photo sound when the intro is paused on the photo", () => {
  const sound = document.createElement("audio");
  const context = (previewPlaying: boolean) =>
    ({
      ...{ previewPlaying, imageLoopCycle: 0, loopMode: "OFF", suggestions: [], advanceIntroPlayback: vi.fn() },
      ...{ insertionSfxRef: { current: sound }, insertionBgmRef: { current: null } },
      ...{ previousInsertionBgmRef: { current: undefined }, selected: { id: "s", inMs: 0, outMs: 3_000 } },
      ...{ selectedAsset: { id: "a", kind: "IMAGE" }, selectedInsertionAudio: { sfxEnabled: true } },
    }) as unknown as Parameters<typeof useIntroPlaybackEffects>[0];
  const { rerender } = renderHook((playing: boolean) => useIntroPlaybackEffects(context(playing)), {
    initialProps: true,
  });
  expect(paused).not.toContain(sound);
  rerender(false);
  expect(paused).toContain(sound);
});
