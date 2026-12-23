import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectStore } from "../src/main/services/project-store";
import { registerIpc } from "../src/main/ipc";

const mock = vi.hoisted(() => ({
  handlers: new Map<string, Function>(),
  root: "",
  openFile: "",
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
    showOpenDialog: async () => ({ canceled: false, filePaths: [mock.openFile] }),
    showMessageBox: async () => ({ response: 1 }),
  },
  ipcMain: { handle: (channel: string, listener: Function) => mock.handlers.set(channel, listener) },
}));

const roots: string[] = [];
afterEach(async () => {
  mock.handlers.clear();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup(override: (args: any[]) => void = () => {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-ipc-security-"));
  roots.push(root);
  mock.root = root;
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const args: any[] = new Array(27).fill({});
  args[0] = store;
  args[16] = {
    getLastDirectory: () => root,
    rememberDirectory: async () => {},
    snapshot: () => ({ renderDefaults: {} }),
    update: vi.fn(async () => ({})),
  };
  args[24] = { setHandlers: () => {}, resetProject: () => {}, setProjectName: () => {} };
  args[25] = { setStatusListener: () => {}, setPhoneBackend: () => {}, projectChanged: () => {} };
  override(args);
  registerIpc(...(args as Parameters<typeof registerIpc>));
  const invoke = (name: string, ...a: unknown[]) =>
    mock.handlers.get(name)!({ sender: { once: () => {}, removeListener: () => {}, isDestroyed: () => false } }, ...a);
  return { invoke, root, userPreferences: args[16] };
}

const outputOk = { purpose: "CONCAT", outputPath: "mock.mp4" };
const youtubeArgs = (
  args: any[],
  upload: unknown,
  retryThumbnail: unknown = vi.fn(async () => ({ status: "UPLOADED" })),
) => {
  args[13] = { upload, retryThumbnail };
  args[15] = { get: async () => outputOk, getForUpload: async () => outputOk };
  args[20] = { acquire: () => () => {} };
  args[26] = { cancel: () => {}, notifySuccess: () => {} };
};

describe("YouTube thumbnail path is never taken from the renderer", () => {
  it("uploads a thumbnail only through a token issued by the import dialog, and passes the resolved path to the sink", async () => {
    const upload = vi.fn(async (_job?: unknown, _options?: unknown) => ({
      videoId: "abcdefghijk",
      thumbnailStatus: "UPLOADED",
    }));
    const { invoke, root } = await setup((args) => youtubeArgs(args, upload));
    mock.openFile = path.join(root, "thumb.jpg");
    await writeFile(mock.openFile, Buffer.alloc(64, 1));
    const imported = (await invoke("publish:thumbnail:choose-import")) as { path: string; uploadToken: string };
    expect(imported.path).toBe(mock.openFile);
    expect(imported.uploadToken).toMatch(/^[0-9a-f-]{36}$/);

    await invoke("youtube:upload", { jobId: "job", thumbnailToken: imported.uploadToken });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]![1]).toMatchObject({ thumbnailPath: mock.openFile });
  });

  it("ignores a raw thumbnailPath supplied by the renderer and rejects unknown tokens before uploading", async () => {
    const upload = vi.fn(async (_job?: unknown, _options?: unknown) => ({
      videoId: "abcdefghijk",
      thumbnailStatus: "UPLOADED",
    }));
    const { invoke } = await setup((args) => youtubeArgs(args, upload));

    await invoke("youtube:upload", { jobId: "job", thumbnailPath: "C:\\Users\\victim\\secret.png" });
    expect(upload.mock.calls[0]![1]).toMatchObject({ thumbnailPath: undefined });

    await expect(invoke("youtube:upload", { jobId: "job", thumbnailToken: "not-issued" })).rejects.toThrow(/縮圖授權/);
    await expect(
      invoke("youtube:upload", { jobId: "job", thumbnailToken: "C:\\Users\\victim\\secret.png" }),
    ).rejects.toThrow(/縮圖授權/);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("retries a thumbnail only for a video uploaded by this app in this session and only with a valid token", async () => {
    const upload = vi.fn(async (_job?: unknown, _options?: unknown) => ({
      videoId: "abcdefghijk",
      thumbnailStatus: "FAILED",
    }));
    const retryThumbnail = vi.fn(async () => ({ status: "UPLOADED" }));
    const { invoke, root } = await setup((args) => youtubeArgs(args, upload, retryThumbnail));
    mock.openFile = path.join(root, "thumb.png");
    await writeFile(mock.openFile, Buffer.alloc(64, 1));
    const { uploadToken } = (await invoke("publish:thumbnail:choose-import")) as { uploadToken: string };

    // A video this app never uploaded (e.g. someone else's, or a guessed ID).
    await expect(invoke("youtube:retry-thumbnail", "zzzzzzzzzzz", uploadToken)).rejects.toThrow(/本程式上傳/);
    expect(retryThumbnail).not.toHaveBeenCalled();

    await invoke("youtube:upload", { jobId: "job" });
    await expect(invoke("youtube:retry-thumbnail", "abcdefghijk", "C:\\secret.png")).rejects.toThrow(/縮圖授權/);
    expect(retryThumbnail).not.toHaveBeenCalled();

    await expect(invoke("youtube:retry-thumbnail", "abcdefghijk", uploadToken)).resolves.toEqual({
      status: "UPLOADED",
    });
    expect(retryThumbnail).toHaveBeenCalledWith("abcdefghijk", mock.openFile, expect.anything());
  });
});

describe("non-local render temporary folders are rejected", () => {
  it("rejects UNC render temp paths in preferences:update, render-temp:validate and render-temp:set-locations", async () => {
    const { invoke, userPreferences } = await setup();
    const unc = "\\\\attacker\\share\\temp";
    await expect(invoke("preferences:update", { renderDefaults: { renderTemporaryFolder: unc } })).rejects.toThrow();
    await expect(
      invoke("preferences:update", {
        renderDefaults: { tempLocations: [{ id: "primary", path: unc, role: "PRIMARY", enabled: true }] },
      }),
    ).rejects.toThrow();
    await expect(invoke("render-temp:validate", unc)).rejects.toThrow();
    expect(userPreferences.update).not.toHaveBeenCalled();
  });

  it("still accepts a writable local folder in preferences:update", async () => {
    const { invoke, root, userPreferences } = await setup();
    await invoke("preferences:update", { renderDefaults: { renderTemporaryFolder: path.join(root, "tmp") } });
    expect(userPreferences.update).toHaveBeenCalledTimes(1);
  });
});
