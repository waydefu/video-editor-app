import { describe, expect, it } from "vitest";
import { resolveRenderDefaults } from "../../src/renderer/components/concat-render/render-defaults";
import type { RenderDefaultsContext } from "../../src/renderer/components/concat-render/render-defaults";
import { buildRenderRequest } from "../../src/renderer/components/concat-render/render-plan";
import type { RenderRequestSettings } from "../../src/renderer/components/concat-render/render-plan";

function preferences(renderDefaults: Record<string, unknown> = {}) {
  return {
    renderDefaults: {
      transitionSeconds: 0.5,
      resolution: "720P",
      includeWatermark: true,
      introPreviewIncludeBgm: true,
      mainPreviewIncludeBgm: false,
      prependIntro: true,
      autoUpload: true,
      ...renderDefaults,
    },
    subtitleBurnInDefaults: { enabled: true, tracks: [] },
    subtitlePreviewStyle: { fontSizePx: 30 },
  } as never;
}

const baseContext: RenderDefaultsContext = {
  isClip: false,
  isIntro: false,
  isMain: true,
  isYoutubeEligible: true,
  initialResolution: undefined,
  hasIntroClips: true,
  projectName: "  我的專案 ",
  assets: [],
};

describe("resolveRenderDefaults", () => {
  it("fills engine defaults for fields older preferences omit", () => {
    const resolved = resolveRenderDefaults(preferences(), baseContext);
    expect(resolved).toMatchObject({
      transitionSeconds: 0.5,
      resolution: "720P",
      videoCodec: "H264_QSV",
      lowMemorySegmented: true,
      highSpeedMode: false,
      maximumRenderRamGiB: 8,
      maximumRenderTempGiB: 100,
      tempLocations: [],
      tempLocationSelection: "AUTO",
      includeWatermark: true,
      bgmScopes: { intro: true, main: true },
      postSuccessPower: { enabled: false, trigger: "RENDER_SUCCESS", action: "SHUTDOWN" },
    });
  });

  it("forces 4K for clips and prefers the caller's initial resolution otherwise", () => {
    expect(resolveRenderDefaults(preferences(), { ...baseContext, isClip: true, isMain: false }).resolution).toBe("4K");
    expect(resolveRenderDefaults(preferences(), { ...baseContext, initialResolution: "480P" }).resolution).toBe("480P");
  });

  it("only offers YouTube subtitle defaults and BGM defaults for the matching purposes", () => {
    const clip = resolveRenderDefaults(preferences(), {
      ...baseContext,
      isClip: true,
      isMain: false,
      isYoutubeEligible: false,
    });
    expect(clip.subtitleBurnIn).toBeUndefined();
    expect(clip.includeBgm).toBeUndefined();
    expect(clip.main).toBeUndefined();
    const intro = resolveRenderDefaults(preferences(), { ...baseContext, isIntro: true, isMain: false });
    expect(intro.includeBgm).toBe(true);
    expect(intro.subtitleBurnIn).toEqual({ enabled: true, tracks: [], styleProfile: { fontSizePx: 30 } });
    expect(intro.main).toBeUndefined();
    expect(resolveRenderDefaults(preferences(), baseContext).includeBgm).toBe(false);
  });

  it("downgrades remembered multichannel audio unless a single multichannel clip is rendered", () => {
    const prefs = preferences({ audioProcessing: { mode: "PRESERVE_MULTICHANNEL" } });
    expect(resolveRenderDefaults(prefs, baseContext).audioProcessing.mode).toBe("ORIGINAL_STEREO");
    const surround = [{ mediaInfo: { audioChannels: 6, audioChannelLayout: "5.1" } }] as never;
    expect(
      resolveRenderDefaults(prefs, { ...baseContext, isClip: true, isMain: false, assets: surround }).audioProcessing
        .mode,
    ).toBe("PRESERVE_MULTICHANNEL");
    const stereo = [{ mediaInfo: { audioChannels: 2, audioChannelLayout: "stereo" } }] as never;
    expect(
      resolveRenderDefaults(prefs, { ...baseContext, isClip: true, isMain: false, assets: stereo }).audioProcessing
        .mode,
    ).toBe("ORIGINAL_STEREO");
  });

  it("prepends the intro only when intro clips exist and the preference is on", () => {
    expect(resolveRenderDefaults(preferences(), baseContext).main?.prependIntro).toBe(true);
    expect(resolveRenderDefaults(preferences(), { ...baseContext, hasIntroClips: false }).main?.prependIntro).toBe(
      false,
    );
    expect(resolveRenderDefaults(preferences({ prependIntro: false }), baseContext).main?.prependIntro).toBe(false);
  });

  it("builds the default start card from the trimmed project name and arms auto upload", () => {
    const main = resolveRenderDefaults(preferences(), baseContext).main!;
    expect(main.mainStartCard.line1).toBe("我的專案");
    expect(main.autoUploadEnabled).toBe(true);
    expect(main.autoUploadStatus).toBe("ARMED");
    expect(resolveRenderDefaults(preferences({ autoUpload: false }), baseContext).main!.autoUploadStatus).toBe(
      "DISABLED",
    );
  });

  it("switches to the official YouTube API when full auto upload is on (main only)", () => {
    const prefs = preferences({ youtubeHandoffMode: "CHROME_DRAG_DROP" });
    expect(resolveRenderDefaults(prefs, baseContext).youtubeHandoffMode).toBe("OFFICIAL_API");
    expect(resolveRenderDefaults(prefs, baseContext).main?.youtubeFullAutoUploadEnabled).toBe(true);
    const off = preferences({ youtubeHandoffMode: "CHROME_DRAG_DROP", youtubeFullAutoUpload: false });
    expect(resolveRenderDefaults(off, baseContext).youtubeHandoffMode).toBe("CHROME_DRAG_DROP");
    expect(resolveRenderDefaults(prefs, { ...baseContext, isIntro: true, isMain: false }).youtubeHandoffMode).toBe(
      "CHROME_DRAG_DROP",
    );
  });
});

describe("buildRenderRequest", () => {
  const settings = {
    outputToken: undefined,
    renderItems: [{ assetId: "a", inMs: 0, outMs: 10, mediaInsertionId: undefined }],
    transitionSeconds: 0.3,
    resolution: "1080P",
    videoCodec: "H264_QSV",
    includeWatermark: true,
    audioProtection: {},
    audioProcessing: {},
    purpose: "CONCAT",
    isMain: true,
    isClip: false,
    isYoutubeEligible: true,
    prependIntro: true,
    subtitleBurnIn: { enabled: true, tracks: [] },
    includeBgm: true,
    bgmScopes: { intro: true, main: false },
    totalEstimatedDurationMs: 1234,
    lowMemorySegmented: true,
    highSpeedMode: false,
    resourceProfile: "LOW_DISK",
    maximumRenderRamGiB: 8,
    maximumRenderTempGiB: 100,
    tempLocations: [],
    tempLocationSelection: "AUTO",
    mainStartCard: { line1: "x" },
  } as unknown as RenderRequestSettings;

  it("includes the main-only pieces for a main render with a prepended intro", () => {
    const request = buildRenderRequest(settings);
    expect(request).toMatchObject({
      outputToken: "",
      prependIntro: true,
      bgmScopes: { intro: true, main: false },
      mainStartCard: { line1: "x" },
      resourceWarningAcknowledged: false,
      estimatedDurationMs: 1234,
      includeBgm: true,
    });
    expect(request).not.toHaveProperty("tempLocations");
  });

  it("drops intro-only pieces for clips and non-YouTube purposes, and carries the TEMP choice when configured", () => {
    const clip = buildRenderRequest(
      {
        ...settings,
        outputToken: "tok",
        isMain: false,
        isClip: true,
        isYoutubeEligible: false,
        tempLocations: [{ id: "p" }] as never,
        tempLocationSelection: "PRIMARY",
      },
      true,
    );
    expect(clip).toMatchObject({
      outputToken: "tok",
      prependIntro: false,
      includeBgm: false,
      subtitleBurnIn: { enabled: false, tracks: [] },
      tempLocationSelection: "PRIMARY",
      resourceWarningAcknowledged: true,
    });
    expect(clip).not.toHaveProperty("bgmScopes");
    expect(clip).not.toHaveProperty("mainStartCard");
  });

  it("disables the intro bgm scope when no intro is prepended", () => {
    const request = buildRenderRequest({ ...settings, prependIntro: false, bgmScopes: { intro: true, main: true } });
    expect(request.bgmScopes).toEqual({ intro: false, main: true });
    expect(request).not.toHaveProperty("mainStartCard");
  });
});
