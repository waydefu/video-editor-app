import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseRenderDiagnosticLine, readLatestRenderDiagnosticLog } from "../src/main/services/render-diagnostic-log";

const roots: string[] = [];

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "render-diagnostic-log-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("render diagnostic log reader", () => {
  it("returns undefined when the render-state folder is missing or has no diagnostic logs", async () => {
    const root = await makeRoot();
    expect(await readLatestRenderDiagnosticLog(path.join(root, "missing"))).toBeUndefined();
    await writeFile(path.join(root, "x.timing.ndjson"), "{}\n");
    expect(await readLatestRenderDiagnosticLog(root)).toBeUndefined();
  });

  it("reads the most recently modified diagnostic log and skips malformed lines", async () => {
    const root = await makeRoot();
    const older = path.join(root, "old.diagnostics.ndjson");
    const newer = path.join(root, "new.diagnostics.ndjson");
    await writeFile(older, '{"at":"2026-01-01T00:00:00.000Z","event":"OLD"}\n');
    await writeFile(
      newer,
      [
        '{"at":"2026-12-06T06:39:15.000Z","checkpointId":"abc","event":"RENDER_STARTED","mode":"HIGH_SPEED"}',
        "not json",
        '{"event":"NO_TIME"}',
        '{"at":"2026-12-06T07:44:58.000Z","event":"VIDEO_BASE_MASTER_CHECKPOINTED","releasedIntermediateBytes":7}',
        "",
      ].join("\n"),
    );
    await utimes(older, new Date("2026-01-01"), new Date("2026-01-01"));
    await utimes(newer, new Date("2026-12-06"), new Date("2026-12-06"));

    const snapshot = await readLatestRenderDiagnosticLog(root);
    expect(snapshot?.fileName).toBe("new.diagnostics.ndjson");
    expect(snapshot?.totalEvents).toBe(2);
    expect(snapshot?.events.map((item) => item.event)).toEqual(["RENDER_STARTED", "VIDEO_BASE_MASTER_CHECKPOINTED"]);
    expect(snapshot?.events[0]).toMatchObject({ checkpointId: "abc", detail: '{"mode":"HIGH_SPEED"}' });
    expect(snapshot?.events[1].detail).toContain("releasedIntermediateBytes");
  });

  it("keeps only the newest events and truncates very long details", async () => {
    const root = await makeRoot();
    const lines = Array.from({ length: 5 }, (_, index) =>
      JSON.stringify({ at: `2026-12-06T00:00:0${index}.000Z`, event: `E${index}` }),
    );
    lines.push(JSON.stringify({ at: "2026-12-06T00:01:00.000Z", event: "BIG", payload: "x".repeat(1000) }));
    await writeFile(path.join(root, "run.diagnostics.ndjson"), lines.join("\n"));

    const snapshot = await readLatestRenderDiagnosticLog(root, 2);
    expect(snapshot?.totalEvents).toBe(6);
    expect(snapshot?.events.map((item) => item.event)).toEqual(["E4", "BIG"]);
    expect(snapshot?.events[1].detail.length).toBeLessThanOrEqual(281);
    expect(snapshot?.events[1].detail.endsWith("…")).toBe(true);
  });
});

describe("parseRenderDiagnosticLine", () => {
  it("rejects arrays, empty lines and records without a string event", () => {
    expect(parseRenderDiagnosticLine("")).toBeUndefined();
    expect(parseRenderDiagnosticLine("[1,2]")).toBeUndefined();
    expect(parseRenderDiagnosticLine('{"at":"x","event":5}')).toBeUndefined();
  });
});
