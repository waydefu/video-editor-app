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

it("stops the photo sound when the film is paused, but not when the next clip starts", async () => {
  Object.defineProperty(window, "sourceApp", {
    configurable: true,
    value: { getUserPreferences: async () => ({}), ensurePreview: async () => ({ url: "preview-media://x" }) },
  });
  const clip = (key: string, startMs: number) => ({ key, sourceId: key, startMs, endMs: startMs + 3_000, inMs: 0 });
  const clock = new FilmClock();
  const props = {
    clock,
    clips: [clip("photo", 0), clip("text", 3_000)].map((item, index) => (index ? { ...item, textLines: ["x"] } : item)),
    film: { totalMs: 6_000, bgm: [], cues: [] },
    project: {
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
    },
  } as unknown as FilmStageProps;
  const { container } = render(<FilmStage {...props} />);
  await act(async () => undefined);
  const sound = [...container.querySelectorAll("audio")].at(-1)!;
  await act(async () => clock.play());
  expect(vi.mocked(HTMLMediaElement.prototype.play).mock.contexts).toContain(sound);
  paused.length = 0;
  await act(async () => clock.advance(3_500));
  expect(paused).not.toContain(sound);
  await act(async () => clock.pause());
  expect(paused).toContain(sound);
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
