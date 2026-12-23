import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerIpc } from "../src/main/ipc";
import { IPC_ARG_GUARDS, validateIpcArgs } from "../src/main/ipc/arg-guards";
import { ProjectStore } from "../src/main/services/project-store";
import { IPC_CHANNELS, IPC_EVENT_CHANNELS, IPC_SEND_CHANNELS } from "../src/shared/ipc-contract";

const mock = vi.hoisted(() => ({
  handlers: new Map<string, Function>(),
  root: "",
  dialogCalls: 0,
}));

// Sender trust has its own tests (ipc-trust.test.ts); here handlers are exercised with synthetic events.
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
    showSaveDialog: async () => {
      mock.dialogCalls += 1;
      return { canceled: true };
    },
    showOpenDialog: async () => {
      mock.dialogCalls += 1;
      return { canceled: true, filePaths: [] };
    },
    showMessageBox: async () => ({ response: 1 }),
  },
  ipcMain: { handle: (channel: string, listener: Function) => mock.handlers.set(channel, listener) },
}));

const root = process.cwd();

/** Every TypeScript source that may register or use IPC channels (ipc.ts plus the per-domain modules). */
async function mainIpcSources(): Promise<string> {
  const dir = path.join(root, "src/main/ipc");
  const modules = (await readdir(dir)).filter((name) => name.endsWith(".ts"));
  const files = ["src/main/ipc.ts", "src/main/main.ts", ...modules.map((name) => `src/main/ipc/${name}`)];
  return (await Promise.all(files.map((file) => readFile(path.join(root, file), "utf8")))).join("\n");
}

const matches = (source: string, pattern: RegExp) => [...source.matchAll(pattern)].map((match) => match[1]);

describe("Electron IPC contract surface", () => {
  it("registers exactly the channels in the contract, once each, with the declared registration kind", async () => {
    const sources = await mainIpcSources();
    const registrations = [...sources.matchAll(/ipcMain\.(handleProject|handle)\(\s*["']([^"']+)["']/g)].map(
      (match) => ({ kind: match[1] === "handleProject" ? "project" : "handle", channel: match[2] }),
    );
    const channels = registrations.map((item) => item.channel);
    expect(channels).toHaveLength(new Set(channels).size);
    expect(new Set(channels)).toEqual(new Set(Object.keys(IPC_CHANNELS)));
    expect(channels.length).toBeGreaterThan(100);
    for (const { kind, channel } of registrations)
      expect(IPC_CHANNELS[channel as keyof typeof IPC_CHANNELS], channel).toBe(kind);
  });

  it("only exposes preload invoke/send/subscribe channels that exist in the contract", async () => {
    const preload = await readFile(path.join(root, "src/main/preload.ts"), "utf8");
    const invoked = matches(preload, /\binvoke\(\s*["']([^"']+)["']/g);
    const sent = matches(preload, /\bsend\(\s*["']([^"']+)["']/g);
    const subscribed = matches(preload, /\bsubscribe\(\s*["']([^"']+)["']/g);
    expect(invoked.length).toBeGreaterThan(100);
    expect(invoked.filter((channel) => !(channel in IPC_CHANNELS))).toEqual([]);
    expect(sent.filter((channel) => !(channel in IPC_SEND_CHANNELS))).toEqual([]);
    expect(subscribed.filter((channel) => !(channel in IPC_EVENT_CHANNELS))).toEqual([]);
    expect(new Set(invoked).size).toBe(invoked.length);
    // Raw ipcRenderer.invoke/send would bypass the typed contract helpers.
    expect(preload.match(/ipcRenderer\.(?:invoke|send)\(/g)?.length).toBe(2);
    // Every contract channel is reachable from the renderer.
    expect(new Set(invoked)).toEqual(new Set(Object.keys(IPC_CHANNELS)));
  });

  it("only sends events and handles messages that exist in the contract", async () => {
    const sources = await mainIpcSources();
    const events = matches(sources, /sendIpcEvent\(\s*[\w.]+,\s*["']([^"']+)["']/g);
    expect(events.length).toBeGreaterThan(10);
    expect(events.filter((channel) => !(channel in IPC_EVENT_CHANNELS))).toEqual([]);
    const messages = matches(sources, /ipcMain\.on\(\s*["']([^"']+)["']/g);
    expect(messages.filter((channel) => !(channel in IPC_SEND_CHANNELS))).toEqual([]);
    expect(sources).not.toMatch(/\.send\(\s*["']/);
  });

  it("keeps boundary guards attached only to known channels", () => {
    for (const channel of Object.keys(IPC_ARG_GUARDS)) expect(channel in IPC_CHANNELS, channel).toBe(true);
  });

  it("keeps render-temp:validate read-only (no preference writes)", async () => {
    const ipc = await mainIpcSources();
    const start = ipc.indexOf('ipcMain.handle("render-temp:validate"');
    const end = ipc.indexOf('ipcMain.handle("render-temp:list"');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = ipc.slice(start, end);
    expect(body).toContain("validateRenderTemporaryFolder(targetPath)");
    expect(body).not.toMatch(/userPreferences/);
  });
});

describe("validateIpcArgs", () => {
  it("accepts well-formed arguments and ignores channels without guards", () => {
    expect(() => validateIpcArgs("source:set-image-duration", ["a", 1200])).not.toThrow();
    expect(() => validateIpcArgs("render-hardware:get", [])).not.toThrow();
    expect(() => validateIpcArgs("render-hardware:get", [true])).not.toThrow();
    expect(() => validateIpcArgs("main:add-media-insertion", ["a", "b", 0])).not.toThrow();
    expect(() => validateIpcArgs("project:undo", ["anything"])).not.toThrow();
  });

  it("names the channel and argument position of the first invalid argument", () => {
    expect(() => validateIpcArgs("main:remove-asset", [42])).toThrow(
      "IPC 參數無效：main:remove-asset 的第 1 個參數必須是文字。",
    );
    expect(() => validateIpcArgs("source:set-image-duration", ["a", Number.NaN])).toThrow(/第 2 個參數必須是數字/);
    expect(() => validateIpcArgs("source:set-photo-sound", ["a", "yes"])).toThrow(/第 2 個參數必須是布林值/);
    expect(() => validateIpcArgs("project:set-photo-sound-delay", ["500"])).toThrow(/第 1 個參數必須是數字/);
    expect(() => validateIpcArgs("concat:start", [null])).toThrow(/第 1 個參數必須是物件/);
    expect(() => validateIpcArgs("concat:start", [[]])).toThrow(/第 1 個參數必須是物件/);
    expect(() => validateIpcArgs("subtitle:set-cues", [{}])).toThrow(/第 1 個參數必須是陣列/);
    expect(() => validateIpcArgs("platform-upload:open-portal", ["YOUTUBE"])).toThrow(/BILIBILI、TIKTOK/);
    expect(() => validateIpcArgs("main:add-media-insertion", ["a", "b", 0, "range"])).toThrow(/第 4 個參數/);
  });
});

const roots: string[] = [];
afterEach(async () => {
  mock.handlers.clear();
  mock.dialogCalls = 0;
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sw-ipc-contract-"));
  roots.push(dir);
  mock.root = dir;
  const store = new ProjectStore(path.join(dir, "data"));
  await store.initialize();
  const args: any[] = new Array(27).fill({});
  args[0] = store;
  args[3] = { start: vi.fn(), estimate: vi.fn() };
  args[14] = { open: vi.fn(), openPortal: vi.fn() };
  args[16] = {
    getLastDirectory: () => dir,
    rememberDirectory: async () => {},
    snapshot: () => ({ renderDefaults: {} }),
    update: vi.fn(async () => ({})),
  };
  args[24] = { setHandlers: () => {}, resetProject: () => {}, setProjectName: () => {} };
  args[25] = { setStatusListener: () => {}, setPhoneBackend: () => {}, projectChanged: () => {} };
  registerIpc(...(args as Parameters<typeof registerIpc>));
  const invoke = (name: string, ...a: unknown[]) =>
    mock.handlers.get(name)!({ sender: { once: () => {}, removeListener: () => {}, isDestroyed: () => false } }, ...a);
  return { invoke, store, args };
}

describe("IPC boundary validation through the registered handlers", () => {
  it("registers every contract channel owned by registerIpc", async () => {
    await setup();
    // main.ts registers these itself: it owns the updater and the agent endpoint.
    const expected = Object.keys(IPC_CHANNELS).filter((channel) => !/^(app:update-|agent-control:)/.test(channel));
    expect(new Set(mock.handlers.keys())).toEqual(new Set(expected));
  });

  it("rejects invalid project-scoped arguments before the store is touched", async () => {
    const { invoke, store } = await setup();
    const remove = vi.spyOn(store, "removeMainAsset");
    const duration = vi.spyOn(store, "setImageDuration");
    await expect(invoke("main:remove-asset", 123)).rejects.toThrow("IPC 參數無效：main:remove-asset");
    await expect(invoke("main:remove-asset")).rejects.toThrow("第 1 個參數必須是文字");
    await expect(invoke("source:set-image-duration", "asset", "3000")).rejects.toThrow("第 2 個參數必須是數字");
    expect(remove).not.toHaveBeenCalled();
    expect(duration).not.toHaveBeenCalled();
  });

  it("still passes valid arguments through to the store", async () => {
    const { invoke, store } = await setup();
    const remove = vi.spyOn(store, "removeMainAsset").mockResolvedValue({} as never);
    await invoke("main:remove-asset", "asset-1");
    expect(remove).toHaveBeenCalledWith("asset-1");
  });

  it("rejects invalid plain-channel arguments before dialogs or services run", async () => {
    const { invoke, args } = await setup();
    await expect(invoke("concat:choose-output", { name: "x" })).rejects.toThrow("IPC 參數無效：concat:choose-output");
    await expect(invoke("concat:start", undefined)).rejects.toThrow("第 1 個參數必須是物件");
    await expect(invoke("platform-upload:open-portal", "YOUTUBE")).rejects.toThrow("IPC 參數無效");
    expect(mock.dialogCalls).toBe(0);
    expect(args[3].start).not.toHaveBeenCalled();
    expect(args[14].openPortal).not.toHaveBeenCalled();
  });

  it("keeps the handler's own friendlier errors for channels the guards deliberately skip", async () => {
    const { invoke } = await setup();
    await expect(invoke("project:set-sort", "NOPE")).rejects.toThrow("排序模式無效。");
    await expect(invoke("ai:models:refresh", "OTHER")).rejects.toThrow("模型服務無效。");
  });
});
