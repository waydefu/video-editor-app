import { describe, expect, it } from "vitest";
import {
  buildEstimateRequest,
  buildRenderItems,
  estimateItemsDurationMs,
  estimateTotalDurationMs,
  outputBlocker,
  renderFailureMessage,
  resourceProfileFor,
  selectedModeEstimate,
  toClipSelections,
} from "../../src/renderer/components/concat-render/render-plan";
import {
  combinedTempCapacity,
  compatibilityStatusLabel,
  defaultTempReserveBytes,
  largestDiskContributors,
  progressLabel,
} from "../../src/renderer/components/concat-render/render-format";
import { suggestedFileName } from "../../src/shared/render-request";
import {
  isRegisteredTempPath,
  projectedFreeAfter,
  selectWizardMoves,
  summarizePreflightTemps,
  totalMoveBytes,
} from "../../src/renderer/components/concat-render/storage-derivations";
import { GIB, RESOLUTION_LABELS } from "../../src/renderer/components/concat-render/constants";

const intro = [{ id: "i1", assetId: "a", fileName: "intro.mp4", inMs: 0, outMs: 2000 }] as never;
const assets = [
  { id: "a", fileName: "a.mp4" },
  { id: "b", fileName: "b.mp4" },
] as never;

describe("render-plan", () => {
  it("picks the resource profile from the two toggles (low memory wins)", () => {
    expect(resourceProfileFor(true, true)).toBe("LOW_DISK");
    expect(resourceProfileFor(false, true)).toBe("HIGH_SPEED");
    expect(resourceProfileFor(false, false)).toBe("BALANCED");
  });

  it("builds render items for an intro purpose from the intro clips only", () => {
    const items = buildRenderItems({
      assets,
      effectiveIntroClips: intro,
      isIntro: true,
      isMain: false,
      mainClips: [{ assetId: "b", inMs: 0, outMs: 10 }] as never,
      prependIntro: true,
    });
    expect(items).toEqual([
      {
        key: "i1",
        assetId: "a",
        fileName: "intro.mp4",
        inMs: 0,
        outMs: 2000,
        mediaInsertionId: undefined,
        section: "INTRO",
      },
    ]);
  });

  it("prepends intro clips (prefixed key) only for main + prependIntro and resolves file names", () => {
    const mainClips = [
      { assetId: "b", inMs: 100, outMs: 900, mediaInsertionId: "m1" },
      { assetId: "zzz", inMs: 0, outMs: 50 },
    ] as never;
    const withIntro = buildRenderItems({
      assets,
      effectiveIntroClips: intro,
      isIntro: false,
      isMain: true,
      mainClips,
      prependIntro: true,
    });
    expect(withIntro.map((item) => item.key)).toEqual(["intro:i1", "b:100:900:m1:0", "zzz:0:50:main:1"]);
    expect(withIntro.map((item) => item.fileName)).toEqual(["intro.mp4", "b.mp4", "zzz"]);
    expect(withIntro.map((item) => item.section)).toEqual(["INTRO", "MAIN", "MAIN"]);
    const withoutIntro = buildRenderItems({
      assets,
      effectiveIntroClips: intro,
      isIntro: false,
      isMain: false,
      mainClips,
      prependIntro: true,
    });
    expect(withoutIntro).toHaveLength(2);
    expect(
      buildRenderItems({
        assets,
        effectiveIntroClips: [],
        isIntro: false,
        isMain: true,
        mainClips: undefined,
        prependIntro: false,
      }),
    ).toEqual([]);
  });

  it("emits mediaInsertionId in clip selections only when present", () => {
    const items = buildRenderItems({
      assets,
      effectiveIntroClips: [],
      isIntro: false,
      isMain: true,
      mainClips: [
        { assetId: "a", inMs: 0, outMs: 10 },
        { assetId: "b", inMs: 5, outMs: 15, mediaInsertionId: "ins" },
      ] as never,
      prependIntro: false,
    });
    expect(toClipSelections(items)).toEqual([
      { assetId: "a", inMs: 0, outMs: 10 },
      { assetId: "b", inMs: 5, outMs: 15, mediaInsertionId: "ins" },
    ]);
  });

  it("subtracts transition overlap and rejects non-positive clips", () => {
    const item = (inMs: number, outMs: number) => ({ inMs, outMs }) as never;
    expect(estimateItemsDurationMs([item(0, 1000), item(0, 2000)], 0.5)).toBe(2500);
    expect(estimateItemsDurationMs([item(0, 1000)], 0.5)).toBe(1000);
    expect(estimateItemsDurationMs([], 0.5)).toBe(0);
    expect(estimateItemsDurationMs([item(0, 100), item(0, 100)], 0.7)).toBe(0);
    expect(estimateItemsDurationMs([item(0, 1000), item(500, 500)], 0.3)).toBeUndefined();
  });

  it("adds the start card duration with a hard-cut or overlapped transition only for main + intro", () => {
    const base = { itemsDurationMs: 10_000, transitionSeconds: 0.5 };
    const card = (transitionStyle: string) => ({ durationSeconds: 4, transitionStyle }) as never;
    expect(
      estimateTotalDurationMs({ ...base, isMain: true, prependIntro: true, mainStartCard: card("HARD_CUT") }),
    ).toBe(14_500);
    expect(estimateTotalDurationMs({ ...base, isMain: true, prependIntro: true, mainStartCard: card("FADE") })).toBe(
      13_500,
    );
    expect(estimateTotalDurationMs({ ...base, isMain: true, prependIntro: false, mainStartCard: card("FADE") })).toBe(
      10_000,
    );
    expect(estimateTotalDurationMs({ ...base, isMain: false, prependIntro: true, mainStartCard: card("FADE") })).toBe(
      10_000,
    );
    expect(
      estimateTotalDurationMs({
        ...base,
        itemsDurationMs: undefined,
        isMain: true,
        prependIntro: true,
        mainStartCard: card("FADE"),
      }),
    ).toBeUndefined();
  });

  it("builds the estimate request, including TEMP choice only when locations exist", () => {
    const renderItems = [{ assetId: "a", inMs: 0, outMs: 10, mediaInsertionId: undefined }] as never;
    const common = {
      outputToken: "tok",
      expectedDurationMs: 123,
      resolution: "1080P",
      videoCodec: "H264_QSV",
      lowMemorySegmented: true,
      highSpeedMode: false,
      resourceProfile: "LOW_DISK",
      maximumRenderRamGiB: 8,
      maximumRenderTempGiB: "AUTO",
      tempLocationSelection: "FALLBACK",
      renderItems,
      transitionSeconds: 0.3,
      generatesStartCard: true,
    } as const;
    const without = buildEstimateRequest({ ...common, tempLocations: [] });
    expect(without).not.toHaveProperty("tempLocations");
    expect(without).not.toHaveProperty("tempLocationSelection");
    expect(without.generatedInputCount).toBe(1);
    expect(without.orderedAssetIds).toEqual(["a"]);
    const locations = [{ id: "p", path: "E:/t", role: "PRIMARY", enabled: true, allowFallback: true }] as never;
    const withTemp = buildEstimateRequest({ ...common, tempLocations: locations, generatesStartCard: false });
    expect(withTemp.tempLocations).toBe(locations);
    expect(withTemp.tempLocationSelection).toBe("FALLBACK");
    expect(withTemp.generatedInputCount).toBe(0);
  });

  it("selects the mode estimate with legacy fallbacks", () => {
    const mode = (name: string) => ({ warnings: [name] }) as never;
    const legacyModes = { lowMemory: mode("lowMemory"), normal: mode("normal") };
    const legacy = { modeEstimates: legacyModes } as never;
    expect(selectedModeEstimate(legacy, "LOW_DISK").warnings).toEqual(["lowMemory"]);
    expect(selectedModeEstimate(legacy, "HIGH_SPEED").warnings).toEqual(["normal"]);
    expect(selectedModeEstimate(legacy, "BALANCED").warnings).toEqual(["normal"]);
    const modern = {
      modeEstimates: {
        ...legacyModes,
        lowDisk: mode("lowDisk"),
        highSpeed: mode("highSpeed"),
        balanced: mode("balanced"),
      },
    } as never;
    expect(selectedModeEstimate(modern, "LOW_DISK").warnings).toEqual(["lowDisk"]);
    expect(selectedModeEstimate(modern, "HIGH_SPEED").warnings).toEqual(["highSpeed"]);
    expect(selectedModeEstimate(modern, "BALANCED").warnings).toEqual(["balanced"]);
  });

  it("maps cancellation failures to the friendly message", () => {
    expect(renderFailureMessage(new Error("使用者取消"))).toEqual({
      message: "已取消輸出；未留下不完整的輸出檔。",
      cancelled: true,
    });
    expect(renderFailureMessage("boom")).toEqual({ message: "boom", cancelled: false });
  });
});

describe("render-format", () => {
  it("reserves 2 GiB on C: and 1 GiB elsewhere", () => {
    expect(defaultTempReserveBytes({ path: "c:/Temp" })).toBe(2 * GIB);
    expect(defaultTempReserveBytes({ path: "E:/Temp" })).toBe(GIB);
  });

  it("lists the three largest non-zero disk contributors", () => {
    const result = largestDiskContributors({
      remainingIntermediatePeakBytes: 5,
      concurrentPartialPeakBytes: 0,
      reusableBaseMasterBytes: undefined,
      estimatedFinalOutputBytes: 9,
      audioTemporaryBytes: 1,
      muxOverheadBytes: 7,
    } as never);
    expect(result).toEqual([
      { label: "最終成品", bytes: 9 },
      { label: "Mux 暫存與容器開銷", bytes: 7 },
      { label: "Final-ready 中繼片段", bytes: 5 },
    ]);
  });

  it("counts schedulable TEMP once per volume using the largest value, skipping unavailable locations", () => {
    expect(
      combinedTempCapacity([
        { volume: "E:/", schedulableBytes: 10, available: true },
        { volume: "E:/", schedulableBytes: 30, available: true },
        { volume: "C:/", schedulableBytes: 5, available: true },
        { volume: "D:/", schedulableBytes: 99, available: false },
      ] as never),
    ).toBe(35);
  });

  it("names files by purpose with a yyyymmdd_hhmm stamp", () => {
    expect(suggestedFileName("CONCAT")).toMatch(/^SceneryWalker_preview_\d{8}_\d{4}\.mp4$/);
    expect(suggestedFileName("INTRO")).toMatch(/^SceneryWalker_intro_/);
    expect(suggestedFileName("CLIP")).toMatch(/^SceneryWalker_4K_clip_/);
  });

  it("labels progress phases", () => {
    expect(progressLabel(undefined)).toBe("正在檢查來源與媒體資訊…");
    expect(progressLabel({ phase: "PREPARING" } as never)).toBe("正在檢查來源與媒體資訊…");
    expect(progressLabel({ phase: "TRANSLATING_SUBTITLES" } as never)).toBe("正在翻譯並排版已確認字幕…");
    expect(progressLabel({ phase: "WAITING_FOR_MEMORY" } as never)).toBe("可用記憶體偏低，暫停送入下一個片段…");
    expect(progressLabel({ phase: "FINALIZING" } as never)).toBe("正在驗證並完成 MP4…");
    expect(progressLabel({ phase: "RENDERING" } as never)).toBe("正在編碼串連預覽…");
  });

  it("describes compatibility domains", () => {
    const label = (domain: object) => compatibilityStatusLabel(domain as never, "影片");
    expect(label({ status: "SAME" })).toBe("影片：相同");
    expect(label({ status: "UNKNOWN" })).toBe("影片：待確認");
    expect(label({ status: "CHANGED", renderAffecting: true })).toBe("影片：已變更");
    expect(label({ status: "CHANGED", renderAffecting: false })).toBe("影片：已變更，不影響轉檔");
    expect(label({ status: "IGNORED", renderAffecting: false, oldValue: "a", newValue: "b" })).toBe(
      "影片：已變更，不影響轉檔",
    );
    expect(label({ status: "IGNORED", renderAffecting: false, oldValue: "a", newValue: "a" })).toBe("影片：不影響轉檔");
  });

  it("exposes pixel dimensions for each resolution", () => {
    expect(RESOLUTION_LABELS["1080P"]).toBe("1920 × 1080");
    expect(RESOLUTION_LABELS["4K"]).toBe("3840 × 2160");
  });
});

describe("storage-derivations", () => {
  const analysis = {
    plan: {
      moveItems: [
        { artifactId: "x", sizeBytes: 100, sourceLocationId: "E", destinationLocationId: "C" },
        { artifactId: "y", sizeBytes: 50, sourceLocationId: "E", destinationLocationId: "C" },
        { artifactId: "z", sizeBytes: 7, sourceLocationId: "C", destinationLocationId: "E" },
      ],
    },
    volumes: [
      { locationId: "E", freeBytes: 1000, role: "PRIMARY" },
      { locationId: "C", freeBytes: 500, role: "FALLBACK" },
    ],
  } as never;

  it("selects wizard moves and totals their size", () => {
    const moves = selectWizardMoves(analysis, ["x", "z"]);
    expect(moves.map((item) => item.artifactId)).toEqual(["x", "z"]);
    expect(totalMoveBytes(moves)).toBe(107);
    expect(selectWizardMoves(undefined, ["x"])).toEqual([]);
  });

  it("projects free space after moves in both directions", () => {
    const moves = selectWizardMoves(analysis, ["x", "y", "z"]);
    expect(projectedFreeAfter(analysis, moves, "E")).toBe(1000 + 150 - 7);
    expect(projectedFreeAfter(analysis, moves, "C")).toBe(500 + 7 - 150);
    expect(projectedFreeAfter(analysis, moves, "missing")).toBeUndefined();
  });

  it("recognizes registered TEMP paths case- and slash-insensitively but not sibling prefixes", () => {
    const locations = [{ path: "E:\\RenderTemp\\" }, { path: "C:/Users/test/Temp" }];
    expect(isRegisteredTempPath("e:/rendertemp", locations)).toBe(true);
    expect(isRegisteredTempPath("E:\\RenderTemp\\job1\\seg.mp4", locations)).toBe(true);
    expect(isRegisteredTempPath("E:/RenderTemp2/job1", locations)).toBe(false);
    expect(isRegisteredTempPath("D:/other", locations)).toBe(false);
  });

  it("splits the estimated TEMP between primary and a different-volume fallback", () => {
    const statuses = [
      { role: "PRIMARY", volume: "E:/", schedulableBytes: 100 },
      { role: "FALLBACK", volume: "E:/", schedulableBytes: 50 },
      { role: "FALLBACK", volume: "C:/", schedulableBytes: 50 },
    ] as never;
    const summary = summarizePreflightTemps({ estimatedTemporaryBytes: 130 } as never, statuses);
    expect(summary.roughPrimaryTempBytes).toBe(100);
    expect(summary.roughFallbackTempBytes).toBe(30);
    expect(summary.preflightFallback).toMatchObject({ volume: "C:/" });
    const fromEstimate = summarizePreflightTemps(
      {
        estimatedTemporaryBytes: 10,
        tempLocationStatuses: [{ role: "PRIMARY", volume: "E:/", schedulableBytes: 100 }],
      } as never,
      statuses,
    );
    expect(fromEstimate.roughPrimaryTempBytes).toBe(10);
    expect(fromEstimate.roughFallbackTempBytes).toBe(0);
    expect(summarizePreflightTemps(undefined, []).roughPrimaryTempBytes).toBe(0);
  });

  it("explains a clip that is too short for the transition before the render starts", () => {
    const item = (fileName: string, outMs: number) => ({ key: fileName, assetId: fileName, fileName, inMs: 0, outMs });
    const base = { project: undefined, isMain: true, generatesStartCard: false };
    const items = [item("a.mp4", 5_000), item("b.mp4", 500)] as never;
    expect(outputBlocker({ ...base, renderItems: items, transitionSeconds: 0.3 })).toBeUndefined();
    expect(outputBlocker({ ...base, renderItems: items, transitionSeconds: 0.5 })).toMatch(
      /第 2 個片段「b\.mp4」只有 0\.5 秒/,
    );
    // A single clip has nothing to cross-fade with, unless a start card is generated in front of it.
    const single = [item("b.mp4", 500)] as never;
    expect(outputBlocker({ ...base, renderItems: single, transitionSeconds: 0.5 })).toBeUndefined();
    expect(
      outputBlocker({ ...base, renderItems: single, transitionSeconds: 0.5, generatesStartCard: true }),
    ).toBeDefined();
  });

  it("refuses to output while a timeline video is still unread", () => {
    const video = (id: string, metadataState: string, durationMs?: number) => ({
      id,
      kind: "VIDEO",
      fileName: `${id}.mp4`,
      metadataState,
      mediaInfo: durationMs ? { durationMs } : undefined,
    });
    const project = (state: string) =>
      ({ timelineOrder: ["a", "b"], sources: [video("a", "READY", 5_000), video("b", state)] }) as never;
    const rest = { isMain: true, renderItems: [], transitionSeconds: 0.3, generatesStartCard: false };
    expect(outputBlocker({ ...rest, project: project("PENDING") })).toMatch(/還在讀取.*b\.mp4/);
    expect(outputBlocker({ ...rest, project: project("FAILED") })).toMatch(/讀不到.*b\.mp4/);
    expect(outputBlocker({ ...rest, project: project("PENDING"), isMain: false })).toBeUndefined();
  });
});
