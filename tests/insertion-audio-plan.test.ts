import { describe, expect, it } from "vitest";
import type {
  AudioTrackGates,
  InsertionAudioSettings,
  ProjectManifest,
  SourceAsset,
  TransitionDurationSec,
} from "../src/shared/domain";
import { buildInsertionAudioPlan, normalizeInsertionAudioSettings } from "../src/shared/insertion-audio-plan";

const audio = (trackId?: string, sfxEnabled = true, trackGates?: AudioTrackGates): InsertionAudioSettings => ({
  ...(trackGates ? { trackGates } : {}),
  sfxEnabled,
  sfxId: "DUNES_CAMERA_SHUTTER_CLICK_14671",
  sfxVolumePercent: 70,
  bgmTrackId: trackId,
  bgmVolumePercent: 28,
  fadeMs: 180,
  loopCrossfadeMs: 120,
});

function asset(id: string, kind: "VIDEO" | "IMAGE", durationMs: number, audioCodec?: string): SourceAsset {
  return {
    id,
    sourcePath: `C:/${id}.${kind === "VIDEO" ? "mp4" : "jpg"}`,
    sourceIdentity: id,
    fileName: id,
    extension: kind === "VIDEO" ? ".mp4" : ".jpg",
    kind,
    sizeBytes: 1,
    fileCreatedAt: "",
    fileModifiedAt: "",
    addedAt: "",
    addedOrder: 0,
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewCacheKey: id,
    metadataState: "READY",
    mediaInfo: { durationMs, audioCodec },
    ...(kind === "IMAGE" ? { imageDurationMs: durationMs } : {}),
  };
}

function fixture(): ProjectManifest {
  const sources = [
    asset("anchor", "VIDEO", 20_000, "aac"),
    asset("a", "IMAGE", 3_000),
    asset("b", "IMAGE", 4_000),
    asset("c", "VIDEO", 6_000, "aac"),
    asset("d", "IMAGE", 3_000),
  ];
  return {
    schemaVersion: 20,
    id: "p",
    name: "test",
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewerVersion: "preview-v5-orientation-planar-safe",
    sortMode: "MANUAL_ORDER",
    createdAt: "",
    updatedAt: "",
    sources,
    timelineOrder: ["anchor"],
    timelineTransitionSeconds: 0.3,
    pendingAssetIds: [],
    excludedMainAssetIds: [],
    recentMainRemovals: [],
    introSegments: [],
    introTargetDurationMs: 90_000,
    introSegmentMaxDurationMs: 15_000,
    colorSettings: { introPresetId: "NATURAL", applyToMain: false },
    introExcludedSegmentIds: [],
    recentIntroRemovals: [],
    placementDecisions: [],
    mediaInsertions: ["a", "b", "c", "d"].map((id, index) => ({
      id: `i-${id}`,
      anchorVideoAssetId: "anchor",
      insertedAssetId: id,
      atMs: 5_000,
      sourceInMs: 0,
      sourceOutMs: sources.find((item) => item.id === id)!.mediaInfo!.durationMs!,
      sequenceIndex: index,
      previousPlacement: "PENDING" as const,
      previousTimelineIndex: 1,
      createdAt: "",
      insertionAudio: audio("music", id !== "c"),
    })),
    mainStartCue: { enabled: true, durationMs: 650 },
    photoSoundEffect: {
      id: "DUNES_CAMERA_SHUTTER_CLICK_14671",
      displayName: "相機快門效果音（SFX）",
      sourceProject: "licensed",
      sourceUrl: "",
      licenseUrl: "",
      sha256: "0AC71ECABF302784F5FFB9483C2939C46B1784AA0D016A322CB6D1A0ECA07B93",
      volumePercent: 70,
    },
    bgmTracks: [
      {
        id: "music",
        sourcePath: "C:/music.mp3",
        fileName: "music.mp3",
        sizeBytes: 1,
        durationMs: 5_000,
        sourceInMs: 0,
        sourceOutMs: 5_000,
        timelineInMs: 0,
        timelineOutMs: 5_000,
        fadeInMs: 0,
        fadeOutMs: 0,
        volumePercent: 35,
        sourcePolicy: "READ_ONLY",
        addedAt: "",
      },
    ],
    sourceAudioVolumePercent: 100,
    aiStoryContext: {
      topic: "",
      locations: [],
      people: [],
      storySummary: "",
      audiencePromise: "",
      subtitleLanguage: "zh-TW",
    },
    subtitleCues: [],
    timelineRevision: 1,
    subtitleTimelineRevision: 1,
    audioMixPolicy: "ORIGINAL_PLUS_BGM_LIMITED_0_95",
  };
}

// Deliberately outside TransitionDurationSec: 0 means "no overlap" (the plan clamps with Math.max(0, ...)).
const NO_TRANSITION = 0 as unknown as TransitionDurationSec;

describe("canonical insertion audio plan", () => {
  it("supports all four independent SFX/BGM combinations", () => {
    expect(normalizeInsertionAudioSettings(audio(undefined, false), "IMAGE")).toMatchObject({
      sfxEnabled: false,
      bgmTrackId: undefined,
    });
    expect(normalizeInsertionAudioSettings(audio(undefined, true), "IMAGE")).toMatchObject({
      sfxEnabled: true,
      bgmTrackId: undefined,
    });
    expect(normalizeInsertionAudioSettings(audio("music", false), "IMAGE", new Set(["music"]))).toMatchObject({
      sfxEnabled: false,
      bgmTrackId: "music",
    });
    expect(normalizeInsertionAudioSettings(audio("music", true), "IMAGE", new Set(["music"]))).toMatchObject({
      sfxEnabled: true,
      bgmTrackId: "music",
    });
  });

  it("merges A3+B4+C6+D3 into one continuous 16 second range without transitions", () => {
    const plan = buildInsertionAudioPlan(fixture(), {
      purpose: "CONCAT",
      transitionSeconds: NO_TRANSITION,
      prependIntro: false,
    });
    const inserted = plan.items.filter((item) => item.instanceId.startsWith("i-"));
    expect(inserted).toHaveLength(4);
    expect(plan.bgmRanges).toHaveLength(1);
    expect(plan.bgmRanges[0]).toMatchObject({
      durationMs: 16_000,
      memberInstanceIds: ["i-a", "i-b", "i-c", "i-d"],
      usesLoop: true,
    });
    expect(plan.bgmRanges[0].loopStrategy).toBe("CROSSFADE");
    expect(inserted.map((item) => item.continuousWithPrevious)).toEqual([false, true, true, true]);
    expect(inserted.map((item) => item.bgmSourcePositionMs)).toEqual([0, 3_000, 2_120, 3_240]);
    expect(plan.sfxEvents.map((item) => item.instanceId)).toEqual(["i-a", "i-b", "i-d"]);
  });

  it("keeps each merged member's BGM volume and fades out with the last member", () => {
    const project = fixture();
    const volumes = { a: 28, b: 28, c: 60, d: 10 };
    project.mediaInsertions = project.mediaInsertions.map((insertion) => ({
      ...insertion,
      insertionAudio: {
        ...insertion.insertionAudio!,
        bgmVolumePercent: volumes[insertion.insertedAssetId as keyof typeof volumes],
        fadeMs: insertion.insertedAssetId === "d" ? 900 : 180,
      },
    }));
    const plan = buildInsertionAudioPlan(project, {
      purpose: "CONCAT",
      transitionSeconds: NO_TRANSITION,
      prependIntro: false,
    });
    expect(plan.bgmRanges).toHaveLength(1);
    expect(plan.bgmRanges[0]).toMatchObject({
      volumePercent: 28,
      fadeInMs: 180,
      fadeOutMs: 900,
      memberVolumes: [
        { offsetMs: 0, volumePercent: 28 },
        { offsetMs: 3_000, volumePercent: 28 },
        { offsetMs: 7_000, volumePercent: 60 },
        { offsetMs: 13_000, volumePercent: 10 },
      ],
    });
  });

  it("uses actual transition overlap and keeps source-video audio independent", () => {
    const plan = buildInsertionAudioPlan(fixture(), { purpose: "CONCAT", transitionSeconds: 0.3, prependIntro: false });
    expect(plan.bgmRanges[0].durationMs).toBe(15_100);
    expect(plan.items.find((item) => item.instanceId === "i-c")?.hasSourceAudio).toBe(true);
    expect(plan.sfxEvents.some((event) => event.instanceId === "i-c")).toBe(false);
  });

  it("splits ranges when the track changes or BGM is disabled", () => {
    const project = fixture();
    project.bgmTracks.push({ ...project.bgmTracks[0], id: "music-2", fileName: "music-2.mp3" });
    project.mediaInsertions[1].insertionAudio = audio("music-2");
    project.mediaInsertions[2].insertionAudio = audio(undefined, false);
    const plan = buildInsertionAudioPlan(project, {
      purpose: "CONCAT",
      transitionSeconds: NO_TRANSITION,
      prependIntro: false,
    });
    expect(plan.bgmRanges.map((range) => range.bgmTrackId)).toEqual(["music", "music-2", "music"]);
    expect(plan.items.find((item) => item.instanceId === "i-c")?.bgmEnabled).toBe(false);
  });

  it("keeps one configured BGM playhead across a clip-level silent gate", () => {
    const project = fixture();
    project.mediaInsertions[1].insertionAudio = audio("music", true, {
      original: true,
      voice: true,
      bgm: false,
      sfx: true,
    });
    const plan = buildInsertionAudioPlan(project, {
      purpose: "CONCAT",
      transitionSeconds: NO_TRANSITION,
      prependIntro: false,
    });
    const inserted = plan.items.filter((item) => item.instanceId.startsWith("i-"));
    expect(plan.bgmRanges).toHaveLength(1);
    expect(plan.bgmRanges[0].memberInstanceIds).toEqual(["i-a", "i-b", "i-c", "i-d"]);
    expect(inserted[1]).toMatchObject({ bgmEnabled: false, bgmTrackId: "music", bgmSourcePositionMs: 3_000 });
    expect(inserted[2]).toMatchObject({ bgmEnabled: true, bgmSourcePositionMs: 2_120 });
  });

  it("keeps repeated Intro occurrences of one asset independent", () => {
    const project = fixture();
    project.introSegments = [
      {
        id: "intro-a",
        assetId: "a",
        fileName: "a",
        inMs: 0,
        outMs: 3_000,
        score: 1,
        reasons: [],
        insertionAudio: audio("music", true),
      },
      {
        id: "intro-b",
        assetId: "a",
        fileName: "a",
        inMs: 0,
        outMs: 3_000,
        score: 1,
        reasons: [],
        insertionAudio: audio(undefined, false),
      },
    ];
    const plan = buildInsertionAudioPlan(project, { purpose: "INTRO", transitionSeconds: NO_TRANSITION });
    expect(plan.items.map((item) => [item.instanceId, item.sfxEnabled, item.bgmEnabled])).toEqual([
      ["intro-a", true, true],
      ["intro-b", false, false],
    ]);
  });

  it("uses only selected Shorts occurrences in their actual output order", () => {
    const project = fixture();
    project.introSegments = [
      {
        id: "first",
        assetId: "a",
        fileName: "a",
        inMs: 0,
        outMs: 3_000,
        score: 1,
        reasons: [],
        insertionAudio: audio("music", true),
      },
      {
        id: "removed",
        assetId: "b",
        fileName: "b",
        inMs: 0,
        outMs: 4_000,
        score: 1,
        reasons: [],
        insertionAudio: audio("music", true),
      },
      {
        id: "last",
        assetId: "d",
        fileName: "d",
        inMs: 0,
        outMs: 3_000,
        score: 1,
        reasons: [],
        insertionAudio: audio(undefined, true),
      },
    ];
    const plan = buildInsertionAudioPlan(project, {
      purpose: "SHORTS",
      shortsSource: "INTRO",
      transitionSeconds: 0.3,
      // This is the actual edited Shorts list, not the persisted Intro.
      clipSelections: [
        { assetId: "d", inMs: 0, outMs: 3_000, introSegmentId: "last" },
        { assetId: "a", inMs: 0, outMs: 3_000, introSegmentId: "first" },
      ],
    });
    expect(plan.items.map((item) => item.instanceId)).toEqual(["last", "first"]);
    expect(plan.timelineDurationMs).toBe(5_700);
    expect(plan.sfxEvents.map((event) => event.instanceId)).toEqual(["last", "first"]);
    expect(plan.bgmRanges.map((range) => range.memberInstanceIds)).toEqual([["first"]]);
  });

  it("uses an explicit intro occurrence ID when identical source ranges have different track gates", () => {
    const project = fixture();
    project.introSegments = [
      {
        id: "first",
        assetId: "a",
        fileName: "a",
        inMs: 0,
        outMs: 3_000,
        score: 1,
        reasons: [],
        insertionAudio: audio("music", true),
      },
      {
        id: "second",
        assetId: "a",
        fileName: "a",
        inMs: 0,
        outMs: 3_000,
        score: 1,
        reasons: [],
        insertionAudio: audio(undefined, false),
      },
    ];
    const plan = buildInsertionAudioPlan(project, {
      purpose: "SHORTS",
      shortsSource: "INTRO",
      clipSelections: [{ assetId: "a", inMs: 0, outMs: 3_000, introSegmentId: "second" }],
    });
    expect(plan.items.map((item) => item.instanceId)).toEqual(["second"]);
    expect(plan.bgmRanges).toEqual([]);
    expect(plan.sfxEvents).toEqual([]);
    expect(() =>
      buildInsertionAudioPlan(project, {
        purpose: "SHORTS",
        shortsSource: "INTRO",
        clipSelections: [{ assetId: "a", inMs: 0, outMs: 3_000 }],
      }),
    ).toThrow(/辨識/);
  });

  it("keeps the global Main-start cue independent from per-clip SFX gates and preserves duration", () => {
    const project = fixture();
    project.sources[0].mainAudioGates = { original: true, voice: false, bgm: false, sfx: false };
    const options = {
      purpose: "CONCAT" as const,
      transitionSeconds: NO_TRANSITION,
      prependIntro: true,
      mainStartCard: {
        durationSeconds: 4,
        line1: "漫步風光",
        line2: "旅程開始",
        line1FontSize1080p: 114,
        line2FontSize1080p: 90,
        lineGap1080p: 122,
        overlayOpacityPercent: 62,
        transitionStyle: "HARD_CUT" as const,
      },
    };
    const plan = buildInsertionAudioPlan(project, options);
    expect(plan.sfxEvents.find((event) => event.sfxId === "SCENERYWALKER_MAIN_START_CHIME_V1")).toMatchObject({
      scope: "MAIN",
      durationMs: 650,
      source: "SYNTHETIC_MAIN_CUE",
    });
    expect(plan.items.find((item) => item.assetId === "anchor")?.gates).toMatchObject({
      voice: false,
      bgm: false,
      sfx: false,
    });
    const duration = plan.timelineDurationMs;
    project.mainStartCue.enabled = false;
    const withoutCue = buildInsertionAudioPlan(project, options);
    expect(withoutCue.timelineDurationMs).toBe(duration);
    expect(withoutCue.sfxEvents.some((event) => event.sfxId === "SCENERYWALKER_MAIN_START_CHIME_V1")).toBe(false);
  });

  describe("Shorts whole-track BGM (issue #72)", () => {
    const shortsProject = () => {
      const project = fixture();
      project.bgmTracks.push({ ...project.bgmTracks[0], id: "music-2", fileName: "second.mp3" });
      project.introSegments = ["first", "second"].map((id, index) => ({
        id,
        assetId: index === 0 ? "a" : "b",
        fileName: index === 0 ? "a" : "b",
        inMs: 0,
        outMs: index === 0 ? 3_000 : 4_000,
        score: 1,
        reasons: [],
        insertionAudio: audio("music", true),
      }));
      return project;
    };
    const base = {
      purpose: "SHORTS" as const,
      shortsSource: "INTRO" as const,
      transitionSeconds: 0.3 as TransitionDurationSec,
      clipSelections: [
        { assetId: "b", inMs: 0, outMs: 4_000, introSegmentId: "second" },
        { assetId: "a", inMs: 0, outMs: 3_000, introSegmentId: "first" },
      ],
    };

    it("plays the chosen track as one continuous looped range from 0 and drops per-occurrence BGM", () => {
      const plan = buildInsertionAudioPlan(shortsProject(), {
        ...base,
        shortsBgm: { trackId: "music-2", volumePercent: 42 },
      });
      expect(plan.timelineDurationMs).toBe(6_700);
      expect(plan.bgmRanges).toHaveLength(1);
      expect(plan.bgmRanges[0]).toMatchObject({
        bgmTrackId: "music-2",
        bgmTrackIndex: 2,
        timelineStartMs: 0,
        timelineEndMs: 6_700,
        durationMs: 6_700,
        sourceInMs: 0,
        sourceSpanMs: 5_000,
        volumePercent: 42,
        memberVolumes: [{ offsetMs: 0, volumePercent: 42 }],
        fadeInMs: 180,
        fadeOutMs: 180,
        usesLoop: true,
        loopStrategy: "CROSSFADE",
        loopCrossfadeMs: 120,
        memberInstanceIds: [],
      });
      expect(plan.items.every((item) => !item.bgmEnabled && !item.bgmTrackId)).toBe(true);
      // SFX stay as they are.
      expect(plan.sfxEvents.map((event) => event.instanceId)).toEqual(["second", "first"]);
    });

    it("does not loop when the track covers the whole Short", () => {
      const project = shortsProject();
      project.bgmTracks[1].sourceOutMs = 20_000;
      const plan = buildInsertionAudioPlan(project, { ...base, shortsBgm: { trackId: "music-2", volumePercent: 30 } });
      expect(plan.bgmRanges[0]).toMatchObject({ usesLoop: false, loopStrategy: "NONE" });
    });

    it("without a chosen track never uses page BGM and keeps per-occurrence insertion BGM", () => {
      const plan = buildInsertionAudioPlan(shortsProject(), base);
      expect(plan.bgmRanges.map((range) => range.memberInstanceIds)).toEqual([["second", "first"]]);
      expect(plan.bgmRanges[0].id).not.toMatch(/^SHORTS:/);
      expect(buildInsertionAudioPlan(shortsProject(), { ...base, includeBgm: false }).bgmRanges).toEqual([]);
    });

    it("ignores the choice when BGM is turned off and rejects an unknown track", () => {
      const off = buildInsertionAudioPlan(shortsProject(), {
        ...base,
        includeBgm: false,
        shortsBgm: { trackId: "music-2", volumePercent: 30 },
      });
      expect(off.bgmRanges).toEqual([]);
      expect(() =>
        buildInsertionAudioPlan(shortsProject(), { ...base, shortsBgm: { trackId: "gone", volumePercent: 30 } }),
      ).toThrow(/找不到 Shorts 指定的背景配樂/);
    });

    it("leaves CONCAT, INTRO and CLIP plans byte-identical even if shortsBgm is passed", () => {
      const project = fixture();
      const shortsBgm = { trackId: "music", volumePercent: 99 };
      const variants = [
        { purpose: "CONCAT" as const, transitionSeconds: 0.3 as TransitionDurationSec, prependIntro: false },
        { purpose: "INTRO" as const, transitionSeconds: 0.3 as TransitionDurationSec },
        { purpose: "CLIP" as const, transitionSeconds: 0.3 as TransitionDurationSec },
      ];
      for (const options of variants) {
        expect(JSON.stringify(buildInsertionAudioPlan(project, { ...options, shortsBgm }))).toBe(
          JSON.stringify(buildInsertionAudioPlan(project, options)),
        );
      }
      expect(buildInsertionAudioPlan(project, variants[0]).bgmRanges).toHaveLength(1);
    });
  });
});

describe("photo sound delay", () => {
  const card = {
    durationSeconds: 4,
    line1: "",
    line2: "",
    line1FontSize1080p: 114,
    line2FontSize1080p: 90,
    lineGap1080p: 122,
    overlayOpacityPercent: 62,
    transitionStyle: "HARD_CUT" as const,
  };
  const segment = (assetId: string, outMs: number) => ({
    ...{ id: `intro-${assetId}`, assetId, fileName: assetId, inMs: 0, outMs, score: 1, reasons: [] },
    insertionAudio: audio("music", true),
  });
  const withPhotos = () => {
    const project = fixture();
    project.introSegments = [segment("a", 3_000), segment("b", 4_000)];
    return project;
  };
  const outputs = {
    CONCAT: { purpose: "CONCAT", prependIntro: true, mainStartCard: card },
    INTRO: { purpose: "INTRO" },
    "SHORTS from the intro": {
      ...{ purpose: "SHORTS", shortsSource: "INTRO" },
      clipSelections: [{ assetId: "a", inMs: 0, outMs: 3_000, introSegmentId: "intro-a" }],
    },
    "SHORTS from the main film": {
      ...{ purpose: "SHORTS", shortsSource: "MAIN" },
      clipSelections: [{ assetId: "a", inMs: 0, outMs: 3_000, mediaInsertionId: "i-a" }],
    },
  } as unknown as Record<string, Parameters<typeof buildInsertionAudioPlan>[1]>;

  it.each(Object.entries(outputs))("moves only the camera sound in %s, and nothing at 0", (_name, options) => {
    const before = buildInsertionAudioPlan(withPhotos(), options);
    expect(before.sfxEvents.some((event) => event.source === "PACKAGED_SHUTTER")).toBe(true);
    expect(JSON.stringify(before)).not.toContain("sfxDelayMs");
    expect(buildInsertionAudioPlan({ ...withPhotos(), photoSoundDelayMs: 0 }, options)).toEqual(before);

    const after = buildInsertionAudioPlan({ ...withPhotos(), photoSoundDelayMs: 500 }, options);
    expect(after.sfxEvents).toEqual(
      before.sfxEvents.map((event) =>
        event.source === "PACKAGED_SHUTTER" ? { ...event, timelineStartMs: event.timelineStartMs + 500 } : event,
      ),
    );
    expect(after.items.map(({ sfxDelayMs: _delay, ...item }) => item)).toEqual(before.items);
    expect(after.bgmRanges).toEqual(before.bgmRanges);
    expect(after.timelineDurationMs).toBe(before.timelineDurationMs);
  });

  it("starts no later than the fade-out of a very short photo", () => {
    const project = { ...withPhotos(), photoSoundDelayMs: 1_500 };
    project.introSegments = [segment("a", 1_000), segment("b", 3_000)];
    const plan = buildInsertionAudioPlan(project, { purpose: "INTRO", transitionSeconds: 0.3 });
    expect(plan.items.map((item) => item.sfxDelayMs)).toEqual([700, 1_500]);
    expect(plan.sfxEvents.map((event) => event.timelineStartMs)).toEqual([700, 700 + 1_500]);
  });
});
