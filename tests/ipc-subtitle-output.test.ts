import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { vi, it, expect, afterEach } from "vitest";
import { ProjectStore, projectSubtitleSnapshotToken } from "../src/main/services/project-store";
import { MediaProbe } from "../src/main/services/media-probe";
import { SourceService } from "../src/main/services/source-service";
import { registerIpc } from "../src/main/ipc";
import type { SubtitleCue } from "../src/shared/domain";
const mock = vi.hoisted(() => ({ handlers: new Map<string, Function>(), root: "", output: "" }));
// These tests exercise admission and handler logic with synthetic events; sender trust has its own tests.
vi.mock("../src/main/services/ipc-trust", () => ({
  ipcTrust: {
    guardHandle: (listener: unknown) => listener,
    guardOn: (_channel: string, listener: unknown) => listener,
  },
}));

vi.mock("electron", () => ({
  app: { getPath: () => mock.root },
  BrowserWindow: { fromWebContents: () => undefined, getAllWindows: () => [] },
  clipboard: {},
  shell: {},
  dialog: {
    showSaveDialog: async () => ({ canceled: false, filePath: mock.output }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [mock.output] }),
  },
  ipcMain: { handle: (channel: string, listener: Function) => mock.handlers.set(channel, listener) },
}));
let roots: string[] = [];
afterEach(async () => {
  mock.handlers.clear();
  await Promise.all(roots.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
async function setup(override?: (args: any[]) => void) {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-ipc-audit-"));
  roots.push(root);
  mock.root = root;
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const args = new Array(27).fill({});
  args[0] = store;
  args[16] = { getLastDirectory: () => root, rememberDirectory: async () => {} };
  args[24] = { setHandlers: () => {}, resetProject: () => {}, setProjectName: () => {} };
  args[25] = { setStatusListener: () => {}, setPhoneBackend: () => {}, projectChanged: () => {} };
  override?.(args);
  registerIpc(...(args as Parameters<typeof registerIpc>));
  const invoke = (name: string, ...a: unknown[]) =>
    mock.handlers.get(name)!({ sender: { once: () => {}, removeListener: () => {}, isDestroyed: () => false } }, ...a);
  mock.output = path.join(root, "test.srt");
  return { store, root, invoke };
}
async function addPhoto(root: string, store: ProjectStore) {
  const src = path.join(root, "photo.jpg");
  await writeFile(src, "photo");
  return new SourceService(store, new MediaProbe()).importSelected([src]);
}
const cue: SubtitleCue = {
  id: "draft-id",
  startMs: 0,
  endMs: 1000,
  text: "AI original",
  reviewStatus: "DRAFT",
  timelineScope: "MAIN",
};
it("R1-11: empty export releases project switch", async () => {
  const { invoke } = await setup();
  const { token } = await invoke("subtitle:choose-output", "test");
  await expect(invoke("subtitle:export", token, ["MAIN"])).rejects.toThrow(/沒有已確認/);
  await invoke("subtitle:cancel-export");
  await expect(invoke("project:new")).resolves.toBeDefined();
});
it("R1-12: deleted draft is rejected", async () => {
  const { root, store, invoke } = await setup();
  await addPhoto(root, store);
  await store.setSubtitleCues([cue]);
  const { token } = await invoke("subtitle:choose-output", "test");
  await invoke("subtitle:save-ai-draft", token, ["MAIN"]);
  await store.setSubtitleCues([]);
  await expect(invoke("subtitle:promote-ai-draft", token, "OVERWRITE")).rejects.toThrow(/不能升級/);
  await expect(readFile(mock.output, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
});
it("R1-13: stale token is rejected after project switch", async () => {
  const { root, store, invoke } = await setup();
  await addPhoto(root, store);
  await store.setSubtitleCues([cue]);
  const { token } = await invoke("subtitle:choose-output", "test");
  await invoke("subtitle:save-ai-draft", token, ["MAIN"]);
  await invoke("project:new");
  await expect(invoke("subtitle:promote-ai-draft", token, "OVERWRITE")).rejects.toThrow(/授權已失效/);
  await expect(readFile(mock.output, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
});
it("R1-14: promotion publishes the human-confirmed correction", async () => {
  const { root, store, invoke } = await setup();
  await addPhoto(root, store);
  await store.setSubtitleCues([cue]);
  const { token } = await invoke("subtitle:choose-output", "test");
  await invoke("subtitle:save-ai-draft", token, ["MAIN"]);
  await store.setSubtitleCues([{ ...cue, text: "Human correction", reviewStatus: "CONFIRMED", userEdited: true }]);
  await invoke("subtitle:promote-ai-draft", token, "OVERWRITE");
  expect(await readFile(mock.output, "utf8")).toContain("Human correction");
  expect(await readFile(mock.output, "utf8")).not.toContain("AI original");
  await expect(invoke("subtitle:promote-ai-draft", token, "OVERWRITE")).rejects.toThrow(/授權已失效/);
});

it("rejects a same-project standalone workspace export using another project's stale token", async () => {
  const { invoke } = await setup();
  const { token } = await invoke("subtitle:choose-output", "test");
  await invoke("project:new");
  await expect(invoke("subtitle:workspace:export", "nonexistent", token)).rejects.toThrow(/授權已失效/);
  await expect(readFile(mock.output, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
});

it("requires a separate SRT output for each timeline scope", async () => {
  const { root, store, invoke } = await setup();
  await addPhoto(root, store);
  await store.setSubtitleCues([{ ...cue, reviewStatus: "CONFIRMED" }]);
  const { token } = await invoke("subtitle:choose-output", "test");
  await expect(invoke("subtitle:export", token, ["MAIN", "INTRO"])).rejects.toThrow(/單一時間軸/);
  await expect(readFile(mock.output, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
});

it("refuses confirmed subtitles after their timeline revision changes", async () => {
  const { root, store, invoke } = await setup();
  await addPhoto(root, store);
  const { token } = await invoke("subtitle:choose-output", "test");
  const current = store.getProject();
  // Represent a legacy/stale manifest where CONFIRMED flags survive a revision bump.
  vi.spyOn(store, "getProject").mockReturnValue({
    ...current,
    subtitleCues: [{ ...cue, reviewStatus: "CONFIRMED" }],
    mainTimelineRevision: 2,
    mainSubtitleReviewRevision: 1,
  });
  await expect(invoke("subtitle:export", token, ["MAIN"])).rejects.toThrow(/時間線已變更/);
  await expect(readFile(mock.output, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
});

it("subtitle save IPC forwards its expected snapshot token and refuses to overwrite a newer edit", async () => {
  const { root, store, invoke } = await setup();
  await addPhoto(root, store);
  await store.setSubtitleCues([{ ...cue, reviewStatus: "CONFIRMED" }]);
  const staleToken = projectSubtitleSnapshotToken(store.getProject());
  const newer = { ...cue, text: "newer edit", reviewStatus: "CONFIRMED" as const };
  await store.setSubtitleCues([newer]);
  await expect(invoke("subtitle:set-cues", [cue], staleToken)).rejects.toThrow(/字幕|時間線/);
  expect(store.getProject().subtitleCues).toEqual([expect.objectContaining({ text: newer.text })]);
  const currentToken = projectSubtitleSnapshotToken(store.getProject());
  await expect(invoke("subtitle:set-cues", [{ ...newer, text: "approved edit" }], currentToken)).resolves.toBeDefined();
  expect(store.getProject().subtitleCues[0].text).toBe("approved edit");
});
