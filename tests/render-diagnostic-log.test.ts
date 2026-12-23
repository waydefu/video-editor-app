import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  keepFinishedDiagnosticLog,
  readLatestRenderDiagnosticLog,
  shortenPaths,
} from "../src/main/services/render-diagnostic-log";

const roots: string[] = [];

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "render-diagnostic-log-"));
  roots.push(root);
  return root;
}

let second = 0;
const line = (event: string, fields: Record<string, unknown> = {}) =>
  JSON.stringify({
    at: new Date(Date.UTC(2026, 0, 1, 0, 0, second++)).toISOString(),
    checkpointId: "abc",
    event,
    ...fields,
  });

async function writeLog(root: string, name: string, lines: string[], day: number): Promise<void> {
  const filePath = path.join(root, name);
  await writeFile(filePath, `${lines.join("\n")}\n`);
  await utimes(filePath, new Date(Date.UTC(2026, 0, day)), new Date(Date.UTC(2026, 0, day)));
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("render diagnostic log reader", () => {
  it("returns undefined when the folder is missing or has no diagnostic log", async () => {
    const root = await makeRoot();
    expect(await readLatestRenderDiagnosticLog(path.join(root, "missing"))).toBeUndefined();
    await writeFile(path.join(root, "x.timing.ndjson"), `${line("ELAPSED_HEARTBEAT")}\n`);
    expect(await readLatestRenderDiagnosticLog(root)).toBeUndefined();
  });

  it("reads the newest log and skips malformed and half-written lines", async () => {
    const root = await makeRoot();
    await writeLog(root, "old.diagnostics.ndjson", [line("OLD")], 1);
    await writeLog(
      root,
      "new.diagnostics.ndjson",
      [
        line("RENDER_STARTED", { mode: "HIGH_SPEED" }),
        "not json",
        "[1,2]",
        '{"event":"NO_TIME"}',
        '{"at":"2026-01-01T00:00:00.000Z","event":5}',
        "",
        line("VIDEO_BASE_MASTER_CHECKPOINTED", { releasedIntermediateBytes: 7 }),
        '{"at":"2026-01-01T00:00:00.000Z","eve',
      ],
      2,
    );
    const snapshot = await readLatestRenderDiagnosticLog(root);
    expect(snapshot).toMatchObject({ fileName: "new.diagnostics.ndjson", totalEvents: 2, hiddenEvents: 0 });
    expect(snapshot).not.toHaveProperty("filePath");
    expect(snapshot?.events.map((item) => item.event)).toEqual(["RENDER_STARTED", "VIDEO_BASE_MASTER_CHECKPOINTED"]);
    expect(snapshot?.events[0].detail).toBe('{"mode":"HIGH_SPEED"}');
  });

  it("removes resource measurements before limiting the number of events", async () => {
    const root = await makeRoot();
    const noise = ["RUNTIME_RESOURCE", "DISK_USAGE", "ADAPTIVE_PAUSED", "WAITING_FOR_MEMORY"].flatMap((event) =>
      Array.from({ length: 100 }, () => line(event, { snapshot: {} })),
    );
    await writeLog(
      root,
      "run.diagnostics.ndjson",
      [line("RENDER_STARTED"), line("SINGLE_PASS_PLAN"), ...noise, line("SEGMENT_FAILED"), ...noise],
      1,
    );
    const all = await readLatestRenderDiagnosticLog(root);
    expect(all).toMatchObject({ totalEvents: 3, hiddenEvents: 800 });
    expect(all?.events.map((item) => item.event)).toEqual(["RENDER_STARTED", "SINGLE_PASS_PLAN", "SEGMENT_FAILED"]);

    const limited = await readLatestRenderDiagnosticLog(root, 2);
    expect(limited?.totalEvents).toBe(3);
    expect(limited?.events.map((item) => item.event)).toEqual(["SINGLE_PASS_PLAN", "SEGMENT_FAILED"]);
  });

  it.each([
    [["RENDER_STARTED", "RENDER_COMPLETED"], "COMPLETED"],
    [["RENDER_STARTED", "RENDER_RAW_ERROR", "RENDER_FAILED"], "FAILED"],
    [["RENDER_STARTED", "RENDER_RAW_ERROR", "RENDER_PAUSED_DISK_SPACE"], "PAUSED"],
    [["RENDER_STARTED", "RENDER_FAILED", "RESUME_STARTED", "SINGLE_PASS_PLAN"], "UNFINISHED"],
    [["RENDER_STARTED", "RENDER_RAW_ERROR"], "UNFINISHED"],
    [["RENDER_STARTED", "RENDER_CANCELLED"], "UNFINISHED"],
  ])("derives the outcome of %j", async (events, outcome) => {
    const root = await makeRoot();
    await writeLog(root, "run.diagnostics.ndjson", [...events.map((event) => line(event)), line("DISK_USAGE")], 1);
    expect((await readLatestRenderDiagnosticLog(root))?.outcome).toBe(outcome);
  });

  it("shows a newer completed job instead of an older failed one", async () => {
    const root = await makeRoot();
    await writeLog(root, "failed.diagnostics.ndjson", [line("RENDER_STARTED"), line("RENDER_FAILED")], 1);
    await writeLog(root, "job.diagnostics.ndjson", [line("RENDER_STARTED")], 1);
    await keepFinishedDiagnosticLog(root, path.join(root, "job.diagnostics.ndjson"), "job", "COMPLETED");
    // A measurement that arrives after the end recreates the original file.
    await writeFile(path.join(root, "job.diagnostics.ndjson"), `${line("DISK_USAGE")}\n`);
    const later = new Date(Date.now() + 60_000);
    await utimes(path.join(root, "job.diagnostics.ndjson"), later, later);

    expect(await readLatestRenderDiagnosticLog(root)).toMatchObject({
      fileName: "job.completed.diagnostics.ndjson",
      outcome: "COMPLETED",
    });
  });

  it("omits FFmpeg arguments, reduces paths to file names and shortens long details", async () => {
    const root = await makeRoot();
    await writeLog(
      root,
      "run.diagnostics.ndjson",
      [
        line("FFMPEG_COMMAND", {
          stage: "BASE_MASTER",
          executable: "D:\\Apps\\ffmpeg.exe",
          args: ["-i", "D:\\Trips\\private.mp4"],
          outputPath: "D:\\Work folder\\part.mkv",
        }),
        line("RENDER_FAILED", {
          error: `D:\\Trips\\clip one.mp4: No such file${"x".repeat(2_000)}`,
          diskState: { failedPath: "D:\\Trips\\part.mkv" },
        }),
        line("BIG", { payload: "y".repeat(1_000) }),
      ],
      1,
    );
    const details = (await readLatestRenderDiagnosticLog(root))!.events.map((item) => item.detail);
    expect(details[0]).toBe('{"stage":"BASE_MASTER","executable":"ffmpeg.exe","outputPath":"part.mkv"}');
    expect(details[1]).toContain('"error":"clip one.mp4: No such file');
    expect(details[1]).toHaveLength(1_001);
    expect(details[2]).toHaveLength(281);
    expect(details[2].endsWith("…")).toBe(true);
    expect(details.join()).not.toMatch(/Trips|Work folder|private/);
  });

  it("keeps the end of a long error, where the reason is", async () => {
    const root = await makeRoot();
    const error = `FFmpeg 串連失敗：Error parsing ${'scale="1920:1080",'.repeat(200)} No such filter: 'nosuch'`;
    await writeLog(root, "run.diagnostics.ndjson", [line("RENDER_RAW_ERROR", { error, stage: "BASE_MASTER" })], 1);
    const detail = (await readLatestRenderDiagnosticLog(root))!.events[0].detail;
    expect(detail).toContain("FFmpeg 串連失敗：Error parsing");
    expect(detail).toContain("No such filter: 'nosuch'");
    expect(detail).toHaveLength(1_001);
  });
});

describe("shortenPaths", () => {
  it.each([
    ["D:\\Trips\\clip one.mp4: No such file", "clip one.mp4: No such file"],
    ["無法讀取 C:/Users/someone/Videos/海邊 1.mp4，請重試", "無法讀取 海邊 1.mp4，請重試"],
    ["C:\\\\Users\\\\someone\\\\a.mp4", "a.mp4"],
    ["C:\\Users\\someone", "…"],
    ["C:\\Users\\someone\\", ""],
    ["subtitles='C\\:/Users/someone/a.ass'", "subtitles='a.ass'"],
    ["\\\\server\\share\\folder\\a.mp4", "a.mp4"],
    // FFmpeg filter texts write network paths with forward slashes; quoted messages double the backslashes.
    ["subtitles='//server/share/folder/a.ass'", "subtitles='a.ass'"],
    ["\\\\\\\\server\\\\share\\\\a.mp4", "a.mp4"],
    ["D:\\a\\x.mp4 -> E:\\b\\y.mp4", "x.mp4 -> y.mp4"],
    // Which drive is full is the point of the message.
    ["發生磁碟：C:\\ / D:\\", "發生磁碟：C:\\ / D:\\"],
    ["https://example.com/a/b 30000/1001 1/2", "https://example.com/a/b 30000/1001 1/2"],
  ])("%s", (text, expected) => {
    expect(shortenPaths(text)).toBe(expected);
  });
});

describe("logs of finished jobs", () => {
  it("keeps the newest ten and never touches other files", async () => {
    const root = await makeRoot();
    for (let day = 1; day <= 11; day += 1)
      await writeLog(root, `old-${day}.completed.diagnostics.ndjson`, [line("RENDER_COMPLETED")], day);
    const others = ["failed.diagnostics.ndjson", "job.timing.ndjson", "project.v082.render-state.json"];
    for (const name of others) await writeLog(root, name, [line("RENDER_FAILED")], 1);
    await writeLog(root, "job.diagnostics.ndjson", [line("RENDER_STARTED")], 1);

    await keepFinishedDiagnosticLog(root, path.join(root, "job.diagnostics.ndjson"), "job", "COMPLETED");

    const kept = Array.from({ length: 9 }, (_, index) => `old-${index + 3}.completed.diagnostics.ndjson`);
    expect((await readdir(root)).sort()).toEqual([...others, ...kept, "job.completed.diagnostics.ndjson"].sort());
    const saved = await readFile(path.join(root, "job.completed.diagnostics.ndjson"), "utf8");
    expect(saved.trim().split("\n").at(-1)).toContain('"event":"RENDER_COMPLETED"');
  });

  it("ignores a log path that is not this job's own file", async () => {
    const root = await makeRoot();
    const state = path.join(root, "state");
    await mkdir(state);
    const outside = path.join(root, "job.diagnostics.ndjson");
    const other = path.join(state, "other.diagnostics.ndjson");
    await writeFile(outside, "keep me");
    await writeFile(other, "keep me");
    await keepFinishedDiagnosticLog(state, outside, "job", "COMPLETED");
    await keepFinishedDiagnosticLog(state, other, "job", "COMPLETED");
    await keepFinishedDiagnosticLog(state, outside, "../job", "COMPLETED");
    expect(await readFile(outside, "utf8")).toBe("keep me");
    expect(await readFile(other, "utf8")).toBe("keep me");
    expect(await readdir(state)).toEqual(["other.diagnostics.ndjson"]);
  });
});
