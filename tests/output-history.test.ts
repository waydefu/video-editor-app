import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, utimes, writeFile, open, rename } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OutputHistoryStore, registerCompletedRender } from "../src/main/services/output-history";
import { fileVersion } from "../src/main/services/file-version";
import type { ConcatRenderResult } from "../src/shared/domain";
import type { MediaProbe } from "../src/main/services/media-probe";

const roots: string[] = [];

async function sha256(filePath: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(filePath))
    .digest("hex");
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("persistent preview output history", () => {
  it("persists completed and cancelled playable renders across restart", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "output-history-"));
    roots.push(root);
    const completePath = path.join(root, "河內 正片 preview.mp4");
    const cancelledPath = path.join(root, "取消後短片.mp4");
    await writeFile(completePath, "complete-mp4");
    await writeFile(cancelledPath, "short-mp4");
    const first = new OutputHistoryStore(path.join(root, "app-data"));
    await first.initialize();
    await first.registerRender(
      {
        jobId: "render-complete",
        outputPath: completePath,
        sizeBytes: 12,
        expectedDurationMs: 20_000,
        transitionSeconds: 0.3,
        resolution: "480P",
        purpose: "CONCAT",
        includedIntroSegmentCount: 2,
      },
      "河內",
    );
    await first.registerRender(
      {
        jobId: "render-cancelled",
        outputPath: cancelledPath,
        sizeBytes: 9,
        expectedDurationMs: 2_000,
        plannedDurationMs: 20_000,
        transitionSeconds: 0.3,
        resolution: "360P",
        purpose: "CONCAT",
        cancelled: true,
      },
      "河內",
    );

    const reopened = new OutputHistoryStore(path.join(root, "app-data"));
    await reopened.initialize();
    expect(await reopened.snapshot()).toMatchObject({
      schemaVersion: 1,
      outputs: [
        { jobId: "render-cancelled", exists: true, cancelled: true },
        { jobId: "render-complete", exists: true, includedIntroSegmentCount: 2, projectName: "河內" },
      ],
    });
  });

  it("removes only the index record and never changes or deletes the MP4", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "output-history-safe-"));
    roots.push(root);
    const outputPath = path.join(root, "含 中文 空格.mp4");
    await writeFile(outputPath, "irreplaceable-preview");
    const before = await sha256(outputPath);
    const store = new OutputHistoryStore(path.join(root, "app-data"));
    await store.initialize();
    await store.registerRender({
      jobId: "safe-record",
      outputPath,
      sizeBytes: 21,
      expectedDurationMs: 1_000,
      transitionSeconds: 0.3,
      resolution: "360P",
      purpose: "CONCAT",
    });
    expect((await store.removeRecord("safe-record")).outputs).toEqual([]);
    expect((await stat(outputPath)).isFile()).toBe(true);
    expect(await sha256(outputPath)).toBe(before);
  });

  it("imports a previously rendered MP4 once and keeps an offline record visible", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "output-history-import-"));
    roots.push(root);
    const outputPath = path.join(root, "以前的 預覽檔.mp4");
    await writeFile(outputPath, "existing-mp4");
    const probe = {
      probe: vi.fn(async () => ({
        width: 1280,
        height: 720,
        displayWidth: 1280,
        displayHeight: 720,
        durationMs: 8_500,
        videoCodec: "h264",
        audioCodec: "aac",
      })),
    } as unknown as MediaProbe;
    const store = new OutputHistoryStore(path.join(root, "app-data"), probe);
    await store.initialize();
    const imported = await store.importExisting([outputPath, outputPath]);
    expect(imported).toMatchObject({ addedCount: 1, duplicateCount: 1, errors: [] });
    expect(imported.history.outputs[0]).toMatchObject({
      fileName: "以前的 預覽檔.mp4",
      origin: "IMPORTED_EXISTING",
      purpose: "UNKNOWN",
      resolution: "720P",
      exists: true,
    });
    await rm(outputPath);
    const offline = await store.snapshot();
    expect(offline.outputs[0]).toMatchObject({ exists: false, fileName: "以前的 預覽檔.mp4" });
    await expect(store.get(offline.outputs[0].jobId)).rejects.toThrow(/移動、刪除或離線/);
  });

  it("deduplicates overlapping imports when both media probes finish before commit", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "output-history-concurrent-"));
    roots.push(root);
    const outputPath = path.join(root, "same.mp4");
    await writeFile(outputPath, "existing media");
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const probe = {
      probe: vi.fn(async () => {
        await barrier;
        return { width: 1280, height: 720, durationMs: 1_000, videoCodec: "h264" };
      }),
    };
    const store = new OutputHistoryStore(path.join(root, "app-data"), probe as unknown as MediaProbe);
    await store.initialize();

    const first = store.importExisting([outputPath]);
    const second = store.importExisting([outputPath]);
    await vi.waitFor(() => expect(probe.probe).toHaveBeenCalledTimes(2));
    release();
    const results = await Promise.all([first, second]);

    expect(results.reduce((total, result) => total + result.addedCount, 0)).toBe(1);
    expect(results.reduce((total, result) => total + result.duplicateCount, 0)).toBe(1);
    expect((await store.snapshot()).outputs).toHaveLength(1);
    const reopened = new OutputHistoryStore(path.join(root, "app-data"));
    await reopened.initialize();
    expect((await reopened.snapshot()).outputs).toHaveLength(1);
  });
});

describe("output file identity (R2-05)", () => {
  const probe = {
    probe: vi.fn(async () => ({
      width: 640,
      height: 360,
      displayWidth: 640,
      displayHeight: 360,
      durationMs: 20_000,
      videoCodec: "h264",
    })),
  } as unknown as MediaProbe;

  async function registeredStore(name: string) {
    const root = await mkdtemp(path.join(os.tmpdir(), "output-identity-"));
    roots.push(root);
    const outputPath = path.join(root, name);
    await writeFile(outputPath, "original bytes");
    const store = new OutputHistoryStore(path.join(root, "app-data"), probe);
    await store.initialize();
    await store.registerRender(
      {
        jobId: "identity-job",
        outputPath,
        sizeBytes: 14,
        expectedDurationMs: 20_000,
        transitionSeconds: 0.3,
        resolution: "360P",
        purpose: "CONCAT",
      },
      "Original project",
      "original-id",
    );
    return { root, outputPath, store };
  }

  it("marks a same-size replacement CHANGED and refuses it as a trusted upload source", async () => {
    const { outputPath, store } = await registeredStore("replaced.mp4");
    const before = await stat(outputPath);
    await writeFile(outputPath, "replaced bytes");
    // Restore the original timestamp so only the content fingerprint can detect the swap.
    await utimes(outputPath, before.atime, before.mtime);

    expect(await store.get("identity-job")).toMatchObject({
      identityState: "CHANGED",
      successful: false,
      exists: true,
      projectName: "Original project",
    });
    await expect(store.getForUpload("identity-job")).rejects.toThrow(/已與登錄時不同/);
    expect(await readFile(outputPath, "utf8")).toBe("replaced bytes");
  });

  it("reports a size or timestamp change in the snapshot without reading the file", async () => {
    const { outputPath, store } = await registeredStore("resized.mp4");
    await writeFile(outputPath, "much longer replacement bytes");
    expect((await store.snapshot()).outputs[0]).toMatchObject({ identityState: "CHANGED", successful: false });
  });

  it("keeps an unchanged output verified and upload-ready", async () => {
    const { store } = await registeredStore("unchanged.mp4");
    expect(await store.get("identity-job")).toMatchObject({ identityState: "VERIFIED", successful: true });
    expect(await store.getForUpload("identity-job")).toMatchObject({ identityState: "VERIFIED" });
    expect((await store.snapshot()).outputs[0]).toMatchObject({ identityState: "VERIFIED" });
  });

  it("lists legacy entries without identity as UNVERIFIED and openable but not upload-ready", async () => {
    const { root, store } = await registeredStore("legacy.mp4");
    const raw = JSON.parse(await readFile(store.historyPath, "utf8"));
    for (const item of raw.outputs) delete item.identity;
    await writeFile(store.historyPath, JSON.stringify(raw));

    const legacy = new OutputHistoryStore(path.join(root, "app-data"), probe);
    await legacy.initialize();
    expect((await legacy.snapshot()).outputs[0]).toMatchObject({ identityState: "UNVERIFIED", exists: true });
    expect(await legacy.get("identity-job")).toMatchObject({ identityState: "UNVERIFIED", exists: true });
    await expect(legacy.getForUpload("identity-job")).rejects.toThrow(/沒有檔案身分資料/);
  });

  it("records a fresh identity when a changed file is removed and chosen again", async () => {
    const { outputPath, store } = await registeredStore("rechosen.mp4");
    await writeFile(outputPath, "replaced bytes");
    await store.removeRecord("identity-job");
    const result = await store.importExisting([outputPath]);
    expect(result).toMatchObject({ addedCount: 1, errors: [] });
    const [reimported] = result.history.outputs;
    expect(await store.getForUpload(reimported.jobId)).toMatchObject({ identityState: "VERIFIED" });
    expect(await readFile(outputPath, "utf8")).toBe("replaced bytes");
  });

  it("confirms a legacy record in place and keeps its project, purpose, duration and created time", async () => {
    const { root, outputPath, store } = await registeredStore("confirm-legacy.mp4");
    const raw = JSON.parse(await readFile(store.historyPath, "utf8"));
    for (const item of raw.outputs) delete item.identity;
    await writeFile(store.historyPath, JSON.stringify(raw));
    const legacy = new OutputHistoryStore(path.join(root, "app-data"), probe);
    await legacy.initialize();
    const before = await legacy.get("identity-job");
    expect(before).toMatchObject({ identityState: "UNVERIFIED" });

    const confirmed = await legacy.confirmIdentity("identity-job");
    expect(confirmed).toMatchObject({
      identityState: "VERIFIED",
      exists: true,
      outputPath: before.outputPath,
      projectName: "Original project",
      projectId: "original-id",
      purpose: "CONCAT",
      durationMs: 20_000,
      resolution: "360P",
      createdAt: before.createdAt,
      successful: true,
    });
    expect(await legacy.getForUpload("identity-job")).toMatchObject({ identityState: "VERIFIED" });

    const onDisk = JSON.parse(await readFile(legacy.historyPath, "utf8"));
    expect(onDisk.schemaVersion).toBe(1);
    expect(onDisk.outputs[0]).toMatchObject({
      jobId: "identity-job",
      projectName: "Original project",
      projectId: "original-id",
      durationMs: 20_000,
    });
    expect(onDisk.outputs[0].identity).toMatchObject({ sizeBytes: 14 });
    expect(await readFile(outputPath, "utf8")).toBe("original bytes");
  });

  it("confirms a replaced file so it becomes VERIFIED and upload-ready with its record fields", async () => {
    const { root, outputPath, store } = await registeredStore("confirm-changed.mp4");
    await writeFile(outputPath, "replaced bytes");
    expect(await store.get("identity-job")).toMatchObject({ identityState: "CHANGED" });

    const confirmed = await store.confirmIdentity("identity-job");
    expect(confirmed).toMatchObject({
      identityState: "VERIFIED",
      projectName: "Original project",
      projectId: "original-id",
      durationMs: 20_000,
    });
    expect(await store.getForUpload("identity-job")).toMatchObject({ identityState: "VERIFIED" });
    expect((await store.snapshot()).outputs[0]).toMatchObject({ identityState: "VERIFIED" });

    const reopened = new OutputHistoryStore(path.join(root, "app-data"), probe);
    await reopened.initialize();
    expect(await reopened.getForUpload("identity-job")).toMatchObject({ identityState: "VERIFIED" });
  });

  it("refuses to confirm a missing or unknown output and leaves the index untouched", async () => {
    const { outputPath, store } = await registeredStore("confirm-missing.mp4");
    const indexBefore = await readFile(store.historyPath, "utf8");
    await rm(outputPath);
    await expect(store.confirmIdentity("identity-job")).rejects.toThrow(/已移動、刪除或離線/);
    await expect(store.confirmIdentity("no-such-job")).rejects.toThrow(/找不到/);
    expect(await readFile(store.historyPath, "utf8")).toBe(indexBefore);
    expect((await store.snapshot()).outputs[0]).toMatchObject({ identityState: "MISSING", exists: false });
  });

  it("confirms only the chosen record and keeps the index format with other legacy entries unverified", async () => {
    const { root, store } = await registeredStore("confirm-one.mp4");
    const other = path.join(root, "other-legacy.mp4");
    await writeFile(other, "other bytes");
    await store.importExisting([other]);
    const raw = JSON.parse(await readFile(store.historyPath, "utf8"));
    for (const item of raw.outputs) delete item.identity;
    await writeFile(store.historyPath, JSON.stringify(raw));

    const legacy = new OutputHistoryStore(path.join(root, "app-data"), probe);
    await legacy.initialize();
    await legacy.confirmIdentity("identity-job");

    const states = Object.fromEntries(
      (await legacy.snapshot()).outputs.map((item) => [item.fileName, item.identityState]),
    );
    expect(states).toEqual({ "confirm-one.mp4": "VERIFIED", "other-legacy.mp4": "UNVERIFIED" });
    const onDisk = JSON.parse(await readFile(legacy.historyPath, "utf8"));
    expect(onDisk.schemaVersion).toBe(1);
    const untouched = onDisk.outputs.find((item: { outputPath: string }) => item.outputPath === other);
    expect(untouched.identity).toBeUndefined();
  });
});

it("refuses a same-size middle-only modification preserving size and mtime", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "history-middle-"));
  roots.push(root);
  const outputPath = path.join(root, "video.mp4");
  const size = 9 * 1024 * 1024;
  await writeFile(outputPath, Buffer.alloc(size, 7));
  // A whole-second timestamp is exactly reproducible across filesystem precision.
  const timestamp = new Date("2025-01-01T00:00:00.000Z");
  await utimes(outputPath, timestamp, timestamp);
  const store = new OutputHistoryStore(root);
  await store.initialize();
  await store.registerRender({
    jobId: "middle-only",
    outputPath,
    sizeBytes: size,
    expectedDurationMs: 1000,
    transitionSeconds: 0.3,
    resolution: "360P",
    purpose: "CONCAT",
  });
  const handle = await open(outputPath, "r+");
  try {
    await handle.write(Buffer.from([42]), 0, 1, Math.floor(size / 2));
  } finally {
    await handle.close();
  }
  await utimes(outputPath, timestamp, timestamp);
  await expect(store.getForUpload("middle-only")).rejects.toThrow(/已與登錄時不同/);
});

it("does not attach old metadata to a different file introduced during import probing", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "history-pending-probe-"));
  roots.push(root);
  const outputPath = path.join(root, "video.mp4");
  await writeFile(outputPath, "first video");
  const probe = {
    probe: vi.fn(async () => {
      await writeFile(outputPath, "replacement data with different length");
      return { videoCodec: "h264", width: 640, height: 360, durationMs: 1000 };
    }),
  } as unknown as MediaProbe;
  const store = new OutputHistoryStore(root, probe);
  await store.initialize();
  const result = await store.importExisting([outputPath]);
  expect(result.addedCount).toBe(0);
  expect(result.errors.join(" ")).toMatch(/變更|改變/);
  expect(result.history.outputs).toEqual([]);
});

it("records complete file SHA-256 and requires fresh confirmation for legacy edge-only identities", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "history-legacy-identity-"));
  roots.push(root);
  const outputPath = path.join(root, "video.mp4");
  await writeFile(outputPath, Buffer.alloc(9 * 1024 * 1024, 7));
  const store = new OutputHistoryStore(root);
  await store.initialize();
  await store.registerRender({
    jobId: "edge-legacy",
    outputPath,
    sizeBytes: (await stat(outputPath)).size,
    expectedDurationMs: 1000,
    transitionSeconds: 0.3,
    resolution: "360P",
    purpose: "CONCAT",
  });
  const raw = JSON.parse(await readFile(store.historyPath, "utf8"));
  expect(raw.outputs[0].identity.fingerprint).toBe(await sha256(outputPath));
  delete raw.outputs[0].identity.algorithm;
  delete raw.outputs[0].identity.version;
  await writeFile(store.historyPath, JSON.stringify(raw));
  const reopened = new OutputHistoryStore(root);
  await reopened.initialize();
  await expect(reopened.getForUpload("edge-legacy")).rejects.toThrow(/舊版不完整/);
  expect((await reopened.confirmIdentity("edge-legacy")).identityState).toBe("VERIFIED");
  const originalVerification = await reopened.getForUpload("edge-legacy");
  await writeFile(outputPath, "new approved file");
  await reopened.confirmIdentity("edge-legacy");
  await expect(originalVerification.validateSource()).rejects.toThrow(/已與登錄時不同/);
  const controller = new AbortController();
  controller.abort();
  await expect(reopened.getForUpload("edge-legacy", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect((await reopened.get("edge-legacy")).identityState).toBe("VERIFIED");
});

describe("render result to history identity handoff", () => {
  it.each(["unchanged", "same-size replacement", "unavailable proof"] as const)(
    "does not trust an unrelated output file (%s)",
    async (mode) => {
      const root = await mkdtemp(path.join(os.tmpdir(), "history-render-version-"));
      roots.push(root);
      const outputPath = path.join(root, "finished.mp4");
      const timestamp = new Date("2025-01-01T00:00:00.000Z");
      await writeFile(outputPath, "render");
      await utimes(outputPath, timestamp, timestamp);
      const expected = fileVersion(await stat(outputPath));
      if (mode === "same-size replacement") {
        const replaced = path.join(root, "other.mp4");
        await writeFile(replaced, "foreign".slice(0, 6));
        await utimes(replaced, timestamp, timestamp);
        await rename(replaced, outputPath);
      }
      const completed: ConcatRenderResult = {
        jobId: "completed-handoff",
        outputPath,
        sizeBytes: expected.size,
        outputFileVersion: mode === "unavailable proof" ? null : expected,
        expectedDurationMs: 1000,
        transitionSeconds: 0.3,
        resolution: "360P",
        purpose: "CONCAT",
      };
      const store = new OutputHistoryStore(root);
      await store.initialize();
      const result = await registerCompletedRender(store, completed);
      const listed = (await store.snapshot()).outputs[0];
      expect(listed.identityState).toBe(mode === "unchanged" ? "VERIFIED" : "UNVERIFIED");
      if (mode === "unchanged") {
        expect(result.historyWarning).toBeUndefined();
        await expect(store.getForUpload(completed.jobId)).resolves.toMatchObject({ outputPath });
      } else {
        expect(result.historyWarning).toContain("成品檔案身分");
        await expect(store.getForUpload(completed.jobId)).rejects.toThrow(/尚未確認/);
      }
      expect(await readFile(outputPath, "utf8")).toBe(mode === "same-size replacement" ? "foreig" : "render");
    },
  );
});
