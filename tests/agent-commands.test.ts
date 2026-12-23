import { text } from "node:stream/consumers";
import { request } from "node:http";
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { helpText, parseCommandLine } from "../src/main/agent/cli";
import { runCommand } from "../src/main/agent/client";
import { answerMcp, serveMcp } from "../src/main/agent/mcp";
import { registerIpc } from "../src/main/ipc";
import { AgentControl } from "../src/main/services/agent-control";
import type { MediaProbe } from "../src/main/services/media-probe";
import { ProjectStore } from "../src/main/services/project-store";
import { RenderCommandState } from "../src/main/services/render-command-state";
import { SourceService } from "../src/main/services/source-service";
import { UserPreferencesStore } from "../src/main/services/user-preferences";
import { commandInputSchema, COMMANDS, type CommandName } from "../src/shared/command-catalog";

const mock = vi.hoisted(() => ({ root: "" }));

vi.mock("electron", () => ({
  app: { getPath: () => mock.root, getAppMetrics: () => [] },
  BrowserWindow: { fromWebContents: () => undefined, getAllWindows: () => [] },
  clipboard: {},
  shell: {},
  dialog: {},
  ipcMain: { handle: () => {} },
}));

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** The app's real store, import and handlers behind a real agent endpoint; only media probing is replaced. */
async function setup() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sw-agent-")));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  mock.root = root;
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const preferences = new UserPreferencesStore(path.join(root, "data"));
  await preferences.initialize();
  const probe = {
    probe: async () => ({ durationMs: 10_000, width: 1920, height: 1080, frameRate: 30, videoCodec: "h264" }),
  } as unknown as MediaProbe;
  const sources = new SourceService(store, probe);
  const args: unknown[] = new Array(27).fill({});
  args[0] = store;
  args[1] = sources;
  args[16] = preferences;
  args[24] = new RenderCommandState(store.getProject().name);
  args[25] = { setStatusListener: () => {}, setPhoneBackend: () => {}, projectChanged: () => {} };
  const { commands } = registerIpc(...(args as Parameters<typeof registerIpc>));
  const control = new AgentControl(commands, {
    userDataPath: root,
    execPath: "/opt/100% App/app",
    cliPath: "/opt/it's/cli.js",
  });
  cleanups.push(() => control.stop());
  await control.start();
  vi.stubEnv("SCENERYWALKER_USER_DATA", root);
  const videos: string[] = [];
  for (const name of ["a.mp4", "b.mp4", "c.mp4"]) {
    videos.push(path.join(root, name));
    await writeFile(videos.at(-1)!, name);
  }
  return { root, store, sources, commands, control, videos };
}

type Overview = {
  version: string;
  clips: { clipId: string; fileName: string; inMs?: number; outMs?: number; cutRanges?: object[] }[];
  pendingClips: { clipId: string }[];
  outputDurationMs: number;
};

async function withClips() {
  const app = await setup();
  const imported = (await runCommand("media_import", { paths: app.videos })) as { addedClipIds: string[] };
  for (const id of imported.addedClipIds) await app.sources.ensureMetadata(id);
  const overview = (await runCommand("project_get", {})) as Overview;
  return { ...app, overview, ids: overview.clips.map((clip) => clip.clipId) };
}

it("imports, trims, cuts, reorders and undoes in the running project", async () => {
  const { store, overview, ids } = await withClips();
  expect(overview.clips.map((clip) => clip.fileName)).toEqual(["a.mp4", "b.mp4", "c.mp4"]);

  await runCommand("clip_trim", { clipId: ids[0], inMs: 1000, outMs: 9000 });
  const cut = (await runCommand("clip_cut", {
    clipId: ids[0],
    ranges: [{ startMs: 3000, endMs: 5000 }],
  })) as Overview;
  expect(cut.clips[0]).toMatchObject({ inMs: 1000, outMs: 9000, cutRanges: [{ startMs: 3000, endMs: 5000 }] });

  const moved = (await runCommand("clip_move", { clipId: ids[2], toIndex: 0 })) as Overview;
  expect(moved.clips.map((clip) => clip.clipId)).toEqual([ids[2], ids[0], ids[1]]);
  expect(store.getProject().timelineOrder).toEqual([ids[2], ids[0], ids[1]]);

  const undone = (await runCommand("undo", {})) as Overview;
  expect(undone.clips.map((clip) => clip.clipId)).toEqual(ids);
});

it("delays the photo sound within its limits", async () => {
  await setup();
  expect(await runCommand("photo_sound_set_delay", { delayMs: 400 })).toMatchObject({ photoSoundDelayMs: 400 });
  await expect(runCommand("photo_sound_set_delay", { delayMs: 1_600 })).rejects.toThrow(/0–1\.5 秒/);
  expect(await runCommand("undo", {})).toMatchObject({ photoSoundDelayMs: 0 });
});

it("refuses an edit based on an older version of the project", async () => {
  const { store, overview, ids } = await withClips();
  await new Promise((resolve) => setTimeout(resolve, 5));
  await store.setPreviewRange(ids[1], 0, 4000); // the user, in the window
  await expect(runCommand("clip_remove", { clipId: ids[1], expectedVersion: overview.version })).rejects.toThrow(
    /已經改過/,
  );
  expect(store.getProject().excludedMainAssetIds).toEqual([]);
});

it("does not call reading a file's length an edit", async () => {
  const { store, sources, videos } = await setup();
  const imported = (await runCommand("media_import", { paths: videos })) as { addedClipIds: string[] };
  const { version } = (await runCommand("project_get", {})) as Overview;
  const before = store.getProject().updatedAt;
  await new Promise((resolve) => setTimeout(resolve, 5));
  await sources.ensureMetadata(imported.addedClipIds[1]);
  expect(store.getProject().updatedAt).not.toBe(before);
  await runCommand("clip_remove", { clipId: imported.addedClipIds[0], expectedVersion: version });
  await expect(
    runCommand("clip_remove", { clipId: imported.addedClipIds[1], expectedVersion: version }),
  ).rejects.toThrow(/已經改過/);
});

it("does not replace an import that is still running", async () => {
  const { sources, videos } = await setup();
  let finish!: () => void;
  const real = sources.importSelected.bind(sources);
  vi.spyOn(sources, "importSelected").mockImplementationOnce(async (...args) => {
    await new Promise<void>((resolve) => (finish = resolve));
    return real(...args);
  });
  const first = runCommand("media_import", { paths: [videos[0]] });
  await vi.waitFor(() => expect(finish).toBeDefined());
  await expect(runCommand("media_import", { paths: [videos[1]] })).rejects.toThrow(/正在匯入/);
  finish();
  expect(((await first) as { addedClipIds: string[] }).addedClipIds).toHaveLength(1);
});

it("saves without overwriting, and never drops an unsaved project", async () => {
  const { root } = await withClips();
  await expect(runCommand("project_new", {})).rejects.toThrow(/還沒存成檔案/);
  await writeFile(path.join(root, "taken.swproj"), "keep me");
  await expect(runCommand("project_save_as", { path: path.join(root, "taken.swproj") })).rejects.toThrow(/已經存在/);
  expect(await readFile(path.join(root, "taken.swproj"), "utf8")).toBe("keep me");

  const saved = path.join(root, "旅行.swproj");
  await runCommand("project_save_as", { path: saved });
  expect(((await runCommand("project_new", {})) as Overview).clips).toEqual([]);
  expect(((await runCommand("project_open", { path: saved })) as Overview).clips).toHaveLength(3);
  await expect(runCommand("project_open", { path: "旅行.swproj" })).rejects.toThrow(/絕對路徑/);
});

it("stores proposed subtitles as drafts and keeps the user's confirmed ones", async () => {
  const { store } = await withClips();
  await store.setSubtitleCues([{ id: "mine", startMs: 0, endMs: 1000, text: "我的字幕" }]);
  const { token } = (await runCommand("subtitles_get", {})) as { token: string };
  await runCommand("subtitles_propose", { token, cues: [{ startMs: 2000, endMs: 3000, text: "代理的字幕" }] });
  expect(store.getProject().subtitleCues).toMatchObject([
    { id: "mine", text: "我的字幕" },
    { text: "代理的字幕", reviewStatus: "DRAFT" },
  ]);
  expect(store.getProject().subtitleCues[0].reviewStatus).not.toBe("DRAFT");
  await expect(
    runCommand("subtitles_propose", { token, cues: [{ startMs: 4000, endMs: 5000, text: "過期" }] }),
  ).rejects.toThrow(/已有新版/);

  // While the user still has to re-check subtitles, a proposal must not count as that check.
  await store.forceSubtitleReReview(["MAIN"]);
  const later = (await runCommand("subtitles_get", {})) as { token: string };
  await expect(
    runCommand("subtitles_propose", { token: later.token, cues: [{ startMs: 4000, endMs: 5000, text: "x" }] }),
  ).rejects.toThrow(/還沒重新確認/);
});

it("checks arguments by name, and keeps path commands away from the phone", async () => {
  const { commands } = await setup();
  await expect(runCommand("clip_trim", { clipId: "a", inMs: "0", outMs: 5 })).rejects.toThrow(/inMs 必須是數字/);
  await expect(runCommand("clip_trim", { clipId: "a", inMs: 0 })).rejects.toThrow(/缺少參數「outMs」/);
  await expect(runCommand("clip_cut", { clipId: "a", ranges: [{ startMs: 1, endMs: 2, x: 3 }] })).rejects.toThrow(
    /沒有「ranges\[0\]\.x」/,
  );
  await expect(runCommand("constructor", {})).rejects.toThrow(/沒有「constructor」/);
  await expect(commands.run("PHONE", "project_open", { path: "/x.swproj" })).rejects.toThrow(/手機不能/);
  await expect(commands.run("PHONE", "project_get", {})).resolves.toMatchObject({ clips: [] });
  for (const [name, spec] of Object.entries(COMMANDS)) {
    // Pausing and cancelling go through the routes that check which render the phone means.
    if (spec.effect === "JOB" && name !== "render_start") expect(spec).not.toHaveProperty("phone");
    if ("phone" in spec) expect(Object.keys(spec.params), name).not.toContain("path");
  }
});

it("answers only local requests that carry the current token and no web origin", async () => {
  const { root, control } = await setup();
  const file = path.join(root, "agent", "endpoint.json");
  const { url, token } = JSON.parse(await readFile(file, "utf8")) as { url: string; token: string };
  const statusOf = (headers: Record<string, string>) =>
    new Promise<number>((resolve, reject) => {
      const call = request(`${url}/commands/project_get`, { method: "POST", headers }, (response) => {
        response.resume();
        resolve(response.statusCode!);
      });
      call.on("error", reject);
      call.end("{}");
    });
  const good = { Authorization: `Bearer ${token}` };
  expect(await statusOf(good)).toBe(200);
  expect(await statusOf({})).toBe(403);
  expect(await statusOf({ Authorization: `Bearer ${"x".repeat(token.length)}` })).toBe(403);
  expect(await statusOf({ ...good, Origin: "https://example.com" })).toBe(403);
  expect(await statusOf({ ...good, Host: "example.com" })).toBe(403);
  if (process.platform !== "win32") expect((await stat(path.dirname(file))).mode & 0o077).toBe(0);

  await control.stop();
  await expect(stat(file)).rejects.toThrow();
  await expect(runCommand("project_get", {})).rejects.toThrow(/連不到 SceneryWalker/);
  await control.start();
  await expect(runCommand("project_get", {})).resolves.toBeTruthy();
  expect((JSON.parse(await readFile(file, "utf8")) as { token: string }).token).not.toBe(token);
});

it("writes a launcher whose path survives app updates", async () => {
  const { root, commands, control } = await setup();
  if (process.platform !== "win32")
    expect(await readFile(control.status().launcherPath, "utf8")).toContain(
      `exec '/opt/100% App/app' '/opt/it'\\''s/cli.js' "$@"`,
    );
  const windows = new AgentControl(commands, {
    userDataPath: path.join(root, "win"),
    execPath: "C:\\100% App\\app.exe",
    cliPath: "C:\\cli.js",
    platform: "win32",
  });
  cleanups.push(() => windows.stop());
  await windows.start();
  const { launcherPath, mcpConfig } = windows.status();
  expect(await readFile(launcherPath, "utf8")).toContain(`"C:\\100%% App\\app.exe" "C:\\cli.js" %*`);
  expect(JSON.parse(mcpConfig).mcpServers.scenerywalker).toEqual({ command: "cmd", args: ["/c", launcherPath, "mcp"] });
});

it("shows the user what was changed from outside, including what failed", async () => {
  const { control, ids } = await withClips();
  await runCommand("clip_remove", { clipId: ids[0] });
  await expect(runCommand("clip_remove", { clipId: "nope" })).rejects.toThrow(/找不到/);
  const { recent } = control.status();
  expect(recent[0]).toMatchObject({ caller: "AGENT", title: "把片段移出影片", error: expect.stringMatching(/找不到/) });
  expect(recent[1]).toMatchObject({ title: "把片段移出影片" });
  expect(recent[1].error).toBeUndefined();
  expect(recent.some((item) => item.title === COMMANDS.project_get.title)).toBe(false);
});

it("speaks MCP: handshake, tool list, a call and a failed call", async () => {
  const input = new PassThrough();
  // Windows' default buffer size; the tool list is larger, so the answers must be consumed while they are sent.
  const output = new PassThrough({ highWaterMark: 16 * 1024 });
  const run = vi.fn(async (name: string) => {
    if (name === "undo") throw new Error("沒有可以復原的修改。");
    return { ok: name };
  });
  const serving = serveMcp(input, output, run);
  const call = (id: number, method: string, params?: object) =>
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  call(1, "initialize", { protocolVersion: "2025-03-26" });
  input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\nnot json\n`);
  call(2, "tools/list");
  call(3, "tools/call", { name: "clip_remove", arguments: { clipId: "a" } });
  call(4, "tools/call", { name: "undo" });
  call(5, "resources/list");
  input.end();
  const received = text(output);
  await serving;
  output.end();
  const answers = new Map(
    (await received)
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .map((answer) => [answer.id, answer]),
  );
  expect(answers.size).toBe(6);
  expect(answers.get(null).error.code).toBe(-32700);
  expect(answers.get(1).result).toMatchObject({ protocolVersion: "2025-03-26", capabilities: { tools: {} } });
  expect(answers.get(2).result.tools).toHaveLength(Object.keys(COMMANDS).length);
  expect(JSON.parse(answers.get(3).result.content[0].text)).toEqual({ ok: "clip_remove" });
  expect(run).toHaveBeenCalledWith("clip_remove", { clipId: "a" });
  expect(answers.get(4).result).toMatchObject({ isError: true, content: [{ text: "沒有可以復原的修改。" }] });
  expect(answers.get(5).error.code).toBe(-32601);
  expect(await answerMcp({ id: 9, method: "tools/call", params: { name: "toString" } }, run)).toHaveProperty("error");
});

it("describes arguments as JSON Schema and parses them from the command line", () => {
  expect(commandInputSchema("clip_cut")).toMatchObject({
    type: "object",
    required: ["clipId", "ranges"],
    additionalProperties: false,
    properties: { ranges: { type: "array", items: { type: "object", required: ["startMs", "endMs"] } } },
  });
  expect(JSON.stringify(Object.keys(COMMANDS).map((name) => commandInputSchema(name as CommandName)))).not.toContain(
    '"optional"',
  );
  expect(parseCommandLine("media_import", ["--paths", "/a b.mp4", "--paths", "/c.mp4"])).toEqual({
    paths: ["/a b.mp4", "/c.mp4"],
  });
  expect(parseCommandLine("render_start", ["--acceptWarnings", "--resolution", "4K"])).toEqual({
    acceptWarnings: true,
    resolution: "4K",
  });
  expect(parseCommandLine("clip_trim", ["--clipId", "7", "--inMs", "0", "--outMs", "1500"])).toEqual({
    clipId: "7",
    inMs: 0,
    outMs: 1500,
  });
  expect(() => parseCommandLine("clip_trim", ["--clip", "7"])).toThrow(/看不懂「--clip」/);
  expect(helpText()).toContain("clip_trim");
  expect(helpText("clip_trim")).toContain("--inMs <number>");
});
