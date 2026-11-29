import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { vi, it, expect, afterEach } from "vitest";
import { ProjectStore } from "../src/main/services/project-store";
import { MediaProbe } from "../src/main/services/media-probe";
import { SourceService } from "../src/main/services/source-service";
import { registerIpc } from "../src/main/ipc";
import type { SubtitleCue } from "../src/shared/domain";
const mock = vi.hoisted(() => ({ handlers: new Map<string, Function>(), root: "", output: "" }));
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
  args[25] = { setStatusListener: () => {} };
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
