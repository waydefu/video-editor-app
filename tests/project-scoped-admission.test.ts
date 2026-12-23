import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { registerIpc } from "../src/main/ipc";
import { ProjectStore } from "../src/main/services/project-store";

const mock = vi.hoisted(() => ({
  handlers: new Map<string, Function>(),
  root: "",
  output: "",
  saveDialog: undefined as undefined | (() => Promise<{ canceled: boolean; filePath?: string }>),
}));

// These tests exercise admission and handler logic with synthetic events; sender trust has its own tests.
vi.mock("../src/main/services/ipc-trust", () => ({
  ipcTrust: {
    guardHandle: (listener: unknown) => listener,
    guardOn: (_channel: string, listener: unknown) => listener,
  },
}));

vi.mock("electron", () => ({
  app: { getPath: () => mock.root, getAppMetrics: () => [] },
  BrowserWindow: { fromWebContents: () => undefined, getAllWindows: () => [] },
  clipboard: {},
  shell: {},
  dialog: {
    showSaveDialog: async () => (mock.saveDialog ? mock.saveDialog() : { canceled: false, filePath: mock.output }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [mock.output] }),
  },
  ipcMain: { handle: (channel: string, listener: Function) => mock.handlers.set(channel, listener) },
}));

const roots: string[] = [];

afterEach(async () => {
  mock.handlers.clear();
  mock.saveDialog = undefined;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function setup(override?: (args: any[]) => void) {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-admission-"));
  roots.push(root);
  mock.root = root;
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const args: any[] = new Array(27).fill({});
  args[0] = store;
  args[16] = { getLastDirectory: () => root, rememberDirectory: async () => {} };
  args[24] = { setHandlers: () => {}, resetProject: () => {}, setProjectName: () => {} };
  args[25] = { setStatusListener: () => {}, setPhoneBackend: () => {}, projectChanged: () => {} };
  override?.(args);
  const registered = registerIpc(...(args as Parameters<typeof registerIpc>));
  const invoke = (name: string, ...a: unknown[]) =>
    mock.handlers.get(name)!({ sender: { once: () => {}, removeListener: () => {}, isDestroyed: () => false } }, ...a);
  mock.output = path.join(root, "picked.mp4");
  return { store, root, invoke, ...registered };
}

it("PR-A06 job first: a project switch is refused while an import is admitted, and allowed after it finishes", async () => {
  const gate = deferred<unknown>();
  const entered = deferred<void>();
  const { invoke } = await setup((args) => {
    args[1] = {
      importSelected: () => {
        entered.resolve();
        return gate.promise;
      },
    };
  });
  const importing = invoke("source:choose-files");
  await entered.promise;
  await expect(invoke("project:new")).rejects.toThrow(/作業正在進行/);
  gate.resolve({
    cancelled: false,
    addedCount: 0,
    duplicateCount: 0,
    unsupportedCount: 0,
    errors: [],
    addedAssetIds: [],
  });
  await importing;
  await expect(invoke("project:new")).resolves.toBeDefined();
});

it("PR-A06 switch first: an import started while New Project runs is refused", async () => {
  const { store, invoke } = await setup((args) => {
    args[1] = { importSelected: async () => ({ cancelled: false, addedCount: 0 }) };
  });
  const gate = deferred<unknown>();
  const newProjectSpy = vi.spyOn(store, "newProject").mockImplementation(() => gate.promise as never);
  const switching = invoke("project:new");
  await vi.waitFor(() => expect(newProjectSpy).toHaveBeenCalled());
  await expect(invoke("source:choose-files")).rejects.toThrow(/正在切換/);
  gate.resolve({ project: store.getProject(), filePath: undefined });
  await switching;
});

it("PR-A06 releases the admission gate when the import fails", async () => {
  const { invoke } = await setup((args) => {
    args[1] = { importSelected: async () => Promise.reject(new Error("boom")) };
  });
  await expect(invoke("source:choose-files")).rejects.toThrow("boom");
  await expect(invoke("project:new")).resolves.toBeDefined();
});

it("rejects direct editing IPC and long-running intro work while switching projects", async () => {
  const analyze = vi.fn();
  const { store, invoke } = await setup((args) => {
    args[4] = { analyze };
  });
  const gate = deferred<unknown>();
  const switchSpy = vi.spyOn(store, "newProject").mockImplementation(() => gate.promise as never);
  const setVolume = vi.spyOn(store, "setSourceAudioVolume");
  const switching = invoke("project:new");
  await vi.waitFor(() => expect(switchSpy).toHaveBeenCalledOnce());
  await expect(invoke("project:set-source-audio-volume", 5)).rejects.toThrow(/正在切換/);
  await expect(invoke("intro:analyze", [], 1000, 500)).rejects.toThrow(/正在切換/);
  expect(setVolume).not.toHaveBeenCalled();
  expect(analyze).not.toHaveBeenCalled();
  gate.resolve({ project: store.getProject(), filePath: undefined });
  await switching;
  await expect(invoke("project:set-source-audio-volume", 50)).resolves.toBeDefined();
});

it("blocks project switch and app close while an ordinary project write is pending", async () => {
  const { store, invoke, blockingWorkReason } = await setup();
  const gate = deferred<unknown>();
  const write = vi.spyOn(store, "setSourceAudioVolume").mockImplementation(() => gate.promise as never);
  const editing = invoke("project:set-source-audio-volume", 5);
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
  expect(blockingWorkReason()).toBeDefined();
  await expect(invoke("project:new")).rejects.toThrow(/作業正在進行/);
  gate.resolve(store.getProject());
  await editing;
  expect(blockingWorkReason()).toBeUndefined();
  await expect(invoke("project:new")).resolves.toBeDefined();
});

it("stale save-as dialog cannot save a replacement project under the original project's filename", async () => {
  const { store, invoke, root } = await setup();
  const held = deferred<{ canceled: boolean; filePath: string }>();
  mock.saveDialog = () => held.promise;
  const saving = invoke("project:save-as").catch((error: Error) => error.message);
  await invoke("project:new");
  held.resolve({ canceled: false, filePath: path.join(root, "old.swproj") });
  expect(await saving).toContain("專案已切換");
  expect(store.getProjectFileState().filePath).toBeUndefined();
});

it("does not preserve an output token across reopening the same project id", async () => {
  const { store, invoke, root } = await setup();
  const file = path.join(root, "saved.swproj");
  await store.saveProjectAs(file, "saved");
  const originalId = store.getProject().id;
  const renderToken = (await invoke("concat:choose-output", "out")).token;
  const thumbnailToken = (await invoke("publish:thumbnail:choose-output", "jpg")).token;
  await store.openProject(file);
  expect(store.getProject().id).toBe(originalId);
  await expect(
    invoke("concat:estimate", { outputToken: renderToken, resolution: "480P", videoCodec: "H264" }),
  ).rejects.toThrow(/授權已失效/);
  await expect(
    invoke("publish:thumbnail:render", { outputToken: thumbnailToken, candidateId: "invalid", format: "jpg" }),
  ).rejects.toThrow(/授權已失效/);
});
