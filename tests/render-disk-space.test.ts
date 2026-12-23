import path from "node:path";
import os from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_DATA_VOLUME_SOFT_RESERVE_BYTES,
  diskPressureLevel,
  estimateResumeAdditionalPeak,
  estimatePeakDiskUsage,
  isEnospcError,
  remainingAdditionalWriteBytes,
  safetyReserveBytes,
  splitRemainingWriteByVolume,
  remainingReservedWriteBytes,
  RenderDiskMonitor,
} from "../src/main/services/render-disk-space";
import { pictureBaseStageRequired } from "../src/main/services/concat-render";

const GIB = 1024 ** 3;

describe("render disk reliability", () => {
  it("does not reserve a new picture/base stage for an audio-only resume", () => {
    expect(pictureBaseStageRequired({ outputPath: "E:\\Masters\\verified.mkv" })).toBe(false);
    expect(pictureBaseStageRequired(undefined)).toBe(true);
  });

  it("subtracts bytes already written from an active job reservation", () => {
    const estimated = 40 * GIB;
    expect(remainingReservedWriteBytes(estimated, 2 * GIB, 7 * GIB)).toBe(35 * GIB);
    expect(remainingReservedWriteBytes(estimated, 2 * GIB, 50 * GIB)).toBe(0);
  });

  it.runIf(process.platform === "win32")(
    "uses independent soft reserves for TEMP and cross-volume final output",
    async () => {
      const monitor = new RenderDiskMonitor({
        tempRoot: "D:\\RenderTemp",
        outputPath: "C:\\Exports\\final.mp4",
        tempLocations: [
          { id: "primary", path: "D:\\RenderTemp", role: "PRIMARY", enabled: true, reserveBytes: 6 * GIB },
        ],
        estimatedRemainingWriteBytes: () => 0,
        estimatedFinalOutputBytes: 0,
        diskSpaceForMonitoring: async () => ({ freeBytes: 5 * GIB, capacityBytes: 500 * GIB }),
      });
      const snapshot = await monitor.snapshot("TEST");
      const primary = snapshot.volumes?.find((item) => item.role === "PRIMARY");
      const output = snapshot.volumes?.find((item) => item.role === "FINAL_OUTPUT");
      expect(primary?.reserveBytes).toBe(6 * GIB);
      expect(output?.reserveBytes).toBe(2 * GIB);
      expect(output?.pressureLevel).toBe("OK");
    },
  );

  it("reports an offline inactive primary without throwing", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "render-monitor-offline-"));
    try {
      const monitor = new RenderDiskMonitor({
        tempRoot: path.join(root, "missing-primary"),
        outputPath: path.join(root, "final.mp4"),
        estimatedRemainingWriteBytes: () => 0,
        estimatedFinalOutputBytes: 0,
        diskSpaceForMonitoring: async (target) => {
          if (target.includes("missing-primary")) throw new Error("offline");
          return { freeBytes: 100 * GIB, capacityBytes: 500 * GIB };
        },
      });
      const snapshot = await monitor.snapshot("TEST");
      expect(snapshot.volumes?.find((item) => item.role === "PRIMARY")).toMatchObject({
        availableForNextJob: false,
        unavailableReason: "OFFLINE_OR_UNREADABLE",
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it.runIf(process.platform === "win32")(
    "uses the largest lifecycle branch instead of summing files that never coexist",
    () => {
      const estimate = estimatePeakDiskUsage({
        remainingIntermediateBytes: 50 * GIB,
        concurrentPartialBytes: 10 * GIB,
        audioTemporaryBytes: 2 * GIB,
        estimatedFinalOutputBytes: 20 * GIB,
        reusableBaseMasterBytes: 20 * GIB,
        currentFreeBytes: 120 * GIB,
        tempPath: "C:\\RenderTemp",
        outputPath: "C:\\Output\\final.mp4",
      });
      expect(estimate.tempVolume).toBe("C:\\");
      expect(estimate.outputVolume).toBe("C:\\");
      expect(estimate.segmentBuildPeakBytes).toBe(60 * GIB);
      expect(estimate.baseMasterBuildPeakBytes).toBe(70 * GIB);
      expect(estimate.peakWorkingBytes).toBe(70 * GIB);
      expect(estimate.safetyReserveBytes).toBeGreaterThanOrEqual(DEFAULT_DATA_VOLUME_SOFT_RESERVE_BYTES);
      expect(estimate.requiredPeakFreeBytes).toBe(estimate.peakWorkingBytes + estimate.safetyReserveBytes);
    },
  );

  it.runIf(process.platform === "win32")("evaluates TEMP and output peaks independently on different volumes", () => {
    const estimate = estimatePeakDiskUsage({
      remainingIntermediateBytes: 50 * GIB,
      concurrentPartialBytes: 10 * GIB,
      audioTemporaryBytes: 2 * GIB,
      estimatedFinalOutputBytes: 20 * GIB,
      reusableBaseMasterBytes: 20 * GIB,
      currentFreeBytes: 45 * GIB,
      currentTempFreeBytes: 100 * GIB,
      currentOutputFreeBytes: 45 * GIB,
      tempPath: "D:\\SceneryWalkerTemp",
      outputPath: "C:\\Output\\final.mp4",
    });
    expect(estimate.tempVolume).toBe("D:\\");
    expect(estimate.outputVolume).toBe("C:\\");
    expect(estimate.tempPeakBytes).toBeGreaterThan(estimate.outputPeakBytes ?? 0);
    expect(estimate.currentTempFreeBytes).toBe(100 * GIB);
    expect(estimate.currentOutputFreeBytes).toBe(45 * GIB);
  });

  it("recognizes Windows/FFmpeg ENOSPC variants and keeps the advisory reserve small", () => {
    expect(isEnospcError(new Error("Task finished with error code: -28 (No space left on device)"))).toBe(true);
    expect(isEnospcError(new Error("Error muxing a packet; Error writing trailer"))).toBe(false);
    expect(isEnospcError(new Error("Error closing file: Invalid argument"))).toBe(false);
    expect(isEnospcError(new Error("FFmpeg reported errno=-28 while writing trailer"))).toBe(true);
    expect(isEnospcError(Object.assign(new Error("io failed"), { code: "ENOSPC" }))).toBe(true);
    expect(isEnospcError(new Error("Cannot allocate memory"))).toBe(false);
    expect(safetyReserveBytes(10 * GIB)).toBe(1 * GIB);
    expect(safetyReserveBytes(200 * GIB)).toBe(1 * GIB);
    expect(path.win32.parse("D:\\x").root).toBe("D:\\");
  });

  it("keeps recommended reserve pressure distinct from a hard inability to finish", () => {
    expect(diskPressureLevel(144 * GIB, 135 * GIB, 20 * GIB)).toBe("WARNING");
    expect(diskPressureLevel(144 * GIB, 145 * GIB, 20 * GIB)).toBe("EMERGENCY");
  });

  it("does not double-count protected v0.79 segments and keeps tracking a base master after it moves", () => {
    const externalSegments = 72_527_956_978;
    const estimate = estimateResumeAdditionalPeak({
      legacyPeakBytes: 138_944_270_919,
      validatedExternalSegmentBytes: externalSegments,
      validatedExternalSegmentDurationMs: 8_976_718,
      expectedDurationMs: 8_970_000,
      estimatedFinalOutputBytes: 42_616_740_592,
    });

    // The 67.55 GiB legacy source already reduces free space. The new write
    // budget contains only Base + Final, never legacyPeak + legacySegments.
    expect(estimate.peakAdditionalBytes).toBeLessThan(138_944_270_919 + externalSegments);
    expect(estimate.baseMasterBytes).toBeGreaterThan(138_944_270_919 - externalSegments);
    expect(estimate.finalVideoBytes).toBe(estimate.baseMasterBytes);
    expect(
      remainingAdditionalWriteBytes(estimate.peakAdditionalBytes, {
        newWorkRootBytes: 0,
        completedBaseMasterBytes: estimate.baseMasterBytes,
        finalOutputBytes: 0,
      }),
    ).toBe(estimate.finalMuxBranchBytes);
    // The corrected estimate may legitimately hard-stop this exact recovery:
    // Base and the stream-copied final coexist, so 144.45 GiB is not enough.
    // This is not caused by charging the protected 67.55 GiB a second time.
    expect(
      diskPressureLevel(
        155_105_148_928,
        estimate.peakAdditionalBytes,
        safetyReserveBytes(estimate.peakAdditionalBytes),
      ),
    ).toBe("EMERGENCY");
  });

  it("charges a cross-volume recovery output from the stream-copied base estimate, not the old delivery estimate", () => {
    const oldDeliveryEstimate = 42_616_740_592;
    const baseMasterEstimate = 103 * GIB;
    const split = splitRemainingWriteByVolume({
      totalRemainingBytes: 210 * GIB,
      estimatedFinalOutputBytes: Math.max(baseMasterEstimate, oldDeliveryEstimate),
      finalOutputBytes: 0,
      sharedVolume: false,
    });
    expect(split.outputRemainingBytes).toBe(baseMasterEstimate);
    expect(split.tempRemainingBytes).toBe(107 * GIB);
  });
});
