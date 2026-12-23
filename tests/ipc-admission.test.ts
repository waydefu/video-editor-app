import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectStore } from "../src/main/services/project-store";
import { registerIpc } from "../src/main/ipc";
import { PostSuccessPowerScheduler } from "../src/main/services/post-success-power";

const mock = vi.hoisted(() => ({
  handlers: new Map<string, Function>(),
  root: "",
  output: "",
  partialChoice: 0,
  // Optional override that lets a test hold a render inside its preflight.
  captureSystemResources: undefined as undefined | ((...args: unknown[]) => Promise<unknown>),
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
    showSaveDialog: async () => ({ canceled: false, filePath: mock.output }),
    showMessageBox: async () => ({ response: mock.partialChoice }),
  },
  ipcMain: { handle: (channel: string, listener: Function) => mock.handlers.set(channel, listener) },
}));

vi.mock("../src/main/services/system-resource", async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    captureSystemResources: (...args: unknown[]) =>
      mock.captureSystemResources ? mock.captureSystemResources(...args) : actual.captureSystemResources(...args),
  };
});

const roots: string[] = [];

afterEach(async () => {
  mock.handlers.clear();
  mock.partialChoice = 0;
  mock.captureSystemResources = undefined;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/**
 * Registers the real IPC handlers with mocked collaborators. Argument positions
 * follow the registerIpc signature in src/main/ipc.ts.
 */
async function setup(override: (args: any[]) => void) {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-ipc-admission-"));
  roots.push(root);
  mock.root = root;
  mock.output = path.join(root, "test.mp4");
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const args: any[] = new Array(27).fill({});
  args[0] = store;
  args[16] = {
    getLastDirectory: () => root,
    rememberDirectory: async () => {},
    snapshot: () => ({ renderDefaults: {} }),
  };
  args[24] = { setHandlers: () => {}, resetProject: () => {}, setProjectName: () => {} };
  args[25] = { setStatusListener: () => {}, setPhoneBackend: () => {}, projectChanged: () => {} };
  override(args);
  registerIpc(...(args as Parameters<typeof registerIpc>));
  const invoke = (name: string, ...a: unknown[]) =>
    mock.handlers.get(name)!({ sender: { once: () => {}, removeListener: () => {}, isDestroyed: () => false } }, ...a);
  return { invoke };
}

const outputOk = { purpose: "CONCAT", outputPath: "mock.mp4" };
const uploadOk = { thumbnailStatus: "FAILED" };

describe("R1-16 YouTube upload admission", () => {
  it("admits only one upload while the output lookup is pending", async () => {
    let resolveOutput!: (value: unknown) => void;
    const outputPromise = new Promise((resolve) => (resolveOutput = resolve));
    const upload = vi.fn(async () => uploadOk);
    const get = vi.fn(() => outputPromise);
    const { invoke } = await setup((args) => {
      args[13] = { upload };
      args[15] = { get, getForUpload: get };
      args[20] = { acquire: () => () => {} };
      args[26] = { cancel: () => {}, notifySuccess: () => {} };
    });

    const one = invoke("youtube:upload", { jobId: "one" });
    const two = invoke("youtube:upload", { jobId: "two" });
    const twoOutcome = two.then(
      () => "resolved",
      (error: Error) => error.message,
    );
    resolveOutput(outputOk);

    expect(await twoOutcome).toContain("已有 YouTube 上傳正在進行中");
    await one;
    expect(upload).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("releases admission after a validation failure so the next upload can run", async () => {
    const upload = vi.fn(async () => uploadOk);
    const get = vi
      .fn()
      .mockResolvedValueOnce({ purpose: "CLIP", outputPath: "clip.mp4" })
      .mockResolvedValueOnce(outputOk);
    const { invoke } = await setup((args) => {
      args[13] = { upload };
      args[15] = { get, getForUpload: get };
      args[20] = { acquire: () => () => {} };
      args[26] = { cancel: () => {}, notifySuccess: () => {} };
    });

    await expect(invoke("youtube:upload", { jobId: "clip" })).rejects.toThrow("單一時間段預覽");
    await expect(invoke("youtube:upload", { jobId: "main" })).resolves.toEqual(uploadOk);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("releases admission after an upload error so a retry can run", async () => {
    const upload = vi.fn().mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce(uploadOk);
    const { invoke } = await setup((args) => {
      args[13] = { upload };
      args[15] = { get: async () => outputOk, getForUpload: async () => outputOk };
      args[20] = { acquire: () => () => {} };
      args[26] = { cancel: () => {}, notifySuccess: () => {} };
    });

    await expect(invoke("youtube:upload", { jobId: "main" })).rejects.toThrow("network down");
    await expect(invoke("youtube:upload", { jobId: "main" })).resolves.toEqual(uploadOk);
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it("does not start the upload when cancelled during the output lookup", async () => {
    let resolveOutput!: (value: unknown) => void;
    const outputPromise = new Promise((resolve) => (resolveOutput = resolve));
    const upload = vi.fn(async () => uploadOk);
    const { invoke } = await setup((args) => {
      args[13] = { upload };
      args[15] = { get: () => outputPromise, getForUpload: () => outputPromise };
      args[20] = { acquire: () => () => {} };
      args[26] = { cancel: () => {}, notifySuccess: () => {} };
    });

    const one = invoke("youtube:upload", { jobId: "one" }).then(
      () => "resolved",
      (error: Error) => error.name,
    );
    await invoke("youtube:cancel-upload");
    resolveOutput(outputOk);

    expect(await one).toBe("AbortError");
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("R2-08 render benchmark admission", () => {
  it("runs at most one benchmark and rejects a second overlapping call", async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => (finish = resolve));
    // Only the first call holds; a second, unguarded call resolves at once so the failure is immediate.
    const run = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({});
    const { invoke } = await setup((args) => {
      args[20] = { acquire: () => () => {} };
      args[22] = { run };
    });

    const one = invoke("render-benchmark:run");
    const two = invoke("render-benchmark:run").then(
      () => "resolved",
      (error: Error) => error.message,
    );

    expect(await two).toContain("效能測試");
    expect(run).toHaveBeenCalledTimes(1);
    finish({});
    await one;
  });

  it("refuses remote render preparation while a benchmark holds the render admission", async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => (finish = resolve));
    const run = vi.fn(() => pending);
    const { invoke } = await setup((args) => {
      args[20] = { acquire: () => () => {} };
      args[22] = { run };
    });

    const one = invoke("render-benchmark:run");
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    // Remote prepare is gated by the same admission and must refuse while the benchmark runs.
    await expect(invoke("remote-control:prepare-render", { outputToken: "x" })).rejects.toThrow("目前不能準備遠端轉檔");
    finish({});
    await one;
  });

  it("blocks a benchmark while a render is still in its preflight", async () => {
    let releaseHold!: (reason: Error) => void;
    mock.captureSystemResources = () =>
      new Promise<never>((_resolve, reject) => {
        releaseHold = reject;
      });
    const run = vi.fn(async () => ({}));
    const { invoke } = await setup((args) => {
      args[20] = { acquire: () => () => {} };
      args[22] = { run };
    });
    const token = (await invoke("concat:choose-output", "test")) as { token: string };

    const render = invoke("concat:start", {
      outputToken: token.token,
      resolution: "360P",
      orderedAssetIds: [],
      transitionSeconds: 0.3,
    }).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(releaseHold).toBeDefined());

    await expect(invoke("render-benchmark:run")).rejects.toThrow("效能測試");
    expect(run).not.toHaveBeenCalled();
    releaseHold(new Error("preflight stopped by test"));
    expect(await render).toContain("preflight stopped by test");
  });

  it("releases benchmark admission after a benchmark failure so a retry can run", async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error("benchmark failed")).mockResolvedValueOnce({ ok: true });
    const { invoke } = await setup((args) => {
      args[20] = { acquire: () => () => {} };
      args[22] = { run };
    });

    await expect(invoke("render-benchmark:run")).rejects.toThrow("benchmark failed");
    await expect(invoke("render-benchmark:run")).resolves.toEqual({ ok: true });
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("S-04 deliberate partial publication", () => {
  it("blocks publication by default and permits it only after the explicit confirmation", async () => {
    const open = vi.fn(async () => ({ message: "opened" }));
    const getForUpload = vi.fn(async () => ({
      jobId: "partial",
      outputPath: "partial.mp4",
      purpose: "CONCAT",
      cancelled: true,
    }));
    const { invoke } = await setup((args) => {
      args[14] = { open };
      args[15] = { getForUpload };
    });
    await expect(invoke("platform-upload:open", "partial", "TIKTOK")).rejects.toThrow(/已取消/);
    expect(open).not.toHaveBeenCalled();
    mock.partialChoice = 1;
    await expect(invoke("platform-upload:open", "partial", "TIKTOK")).resolves.toEqual({ message: "opened" });
    expect(open).toHaveBeenCalledExactlyOnceWith("partial.mp4", "TIKTOK");
    expect(getForUpload).toHaveBeenCalledTimes(2);
  });
});

it("cancellation during resume preflight prevents the actual render from starting and releases admission", async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => (finish = resolve));
  const analyzeResumeStorage = vi.fn(() => pending);
  const resume = vi.fn();
  const benchmark = vi.fn(async () => ({ ok: true }));
  const { invoke } = await setup((args) => {
    args[3] = { analyzeResumeStorage, resume };
    args[20] = { acquire: () => () => {} };
    args[22] = { run: benchmark };
    args[26] = { cancel: () => {}, isScheduled: false };
  });
  const running = invoke("concat:resume", "abcdef01").catch((cause: Error) => cause.name);
  await vi.waitFor(() => expect(analyzeResumeStorage).toHaveBeenCalledOnce());
  await invoke("concat:cancel");
  finish({ canResumeWithoutCleanup: true });
  expect(await running).toBe("AbortError");
  expect(resume).not.toHaveBeenCalled();
  await expect(invoke("render-benchmark:run")).resolves.toEqual({ ok: true });
});

it("checkpoint movement claims the render admission before any asynchronous operation", async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => (finish = resolve));
  const move = vi.fn(() => pending);
  const benchmark = vi.fn(async () => ({ ok: true }));
  const { invoke } = await setup((args) => {
    args[3] = { executeResumeStoragePlan: move };
    args[20] = { acquire: () => () => {} };
    args[22] = { run: benchmark };
  });
  const moving = invoke("concat:execute-resume-storage-plan", {
    checkpointId: "abcdef01",
    planId: "plan",
    artifactIds: ["artifact"],
  });
  await vi.waitFor(() => expect(move).toHaveBeenCalledOnce());
  await expect(invoke("render-benchmark:run")).rejects.toThrow(/效能測試/);
  await expect(invoke("project:new")).rejects.toThrow(/作業正在進行/);
  expect(benchmark).not.toHaveBeenCalled();
  finish({});
  await moving;
  await expect(invoke("render-benchmark:run")).resolves.toEqual({ ok: true });
});

it("rejects visual subtitle reentry while the first request is still in source selection", async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => (finish = resolve));
  const snapshot = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({ outputs: [] });
  const { invoke } = await setup((args) => {
    args[15] = { snapshot };
  });
  const first = invoke("subtitle:visual-job:start", {}).catch((cause: Error) => cause.message);
  await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(1));
  await expect(invoke("subtitle:visual-job:start", {})).rejects.toThrow(/進行中/);
  expect(snapshot).toHaveBeenCalledTimes(1);
  finish({ outputs: [] });
  expect(await first).toContain("找不到可分析");
  await expect(invoke("subtitle:visual-job:start", {})).rejects.toThrow(/找不到可分析/);
  expect(snapshot).toHaveBeenCalledTimes(2);
});

it("YouTube account mutation, authentication and a thumbnail retry cannot race an upload", async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => (finish = resolve));
  const upload = vi.fn(async () => uploadOk);
  const connect = vi.fn();
  const disconnect = vi.fn(async () => ({ disconnected: true }));
  const retryThumbnail = vi.fn();
  const update = vi.fn();
  const { invoke } = await setup((args) => {
    args[12] = { update };
    args[13] = { upload, connect, disconnect, retryThumbnail };
    args[15] = { getForUpload: () => pending };
    args[20] = { acquire: () => () => {} };
    args[26] = { cancel: () => {}, notifySuccess: () => {} };
  });
  const uploading = invoke("youtube:upload", { jobId: "one" });
  for (const [channel, ...params] of [
    ["youtube:connect"],
    ["youtube:disconnect"],
    ["youtube:retry-thumbnail", "video", "thumbnail.jpg"],
    ["youtube:update-settings", {}],
  ])
    await expect(invoke(channel as string, ...params)).rejects.toThrow(/已有 YouTube 上傳/);
  expect(connect).not.toHaveBeenCalled();
  expect(disconnect).not.toHaveBeenCalled();
  expect(retryThumbnail).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  finish(outputOk);
  await uploading;
  await expect(invoke("youtube:disconnect")).resolves.toEqual({ disconnected: true });
});

it("cancels an already scheduled power action when the user disables it in preferences", async () => {
  const scheduler = new PostSuccessPowerScheduler({ executor: vi.fn(async () => undefined) });
  const original = { enabled: true, trigger: "RENDER_SUCCESS", action: "SHUTDOWN" } as const;
  const disabled = { ...original, enabled: false };
  scheduler.notifySuccess("RENDER_SUCCESS", original);
  try {
    const { invoke } = await setup((args) => {
      args[16] = { update: vi.fn(async () => ({ renderDefaults: { postSuccessPower: disabled } })) };
      args[26] = scheduler;
    });
    await invoke("preferences:update", { renderDefaults: { postSuccessPower: disabled } });
    expect(scheduler.status().state).toBe("CANCELLED");
  } finally {
    scheduler.stop();
  }
});

it("cancels a scheduled power action immediately even when saving the disable preference fails", async () => {
  const scheduler = new PostSuccessPowerScheduler({ executor: vi.fn(async () => undefined) });
  const original = { enabled: true, trigger: "RENDER_SUCCESS", action: "SHUTDOWN" } as const;
  const disabled = { ...original, enabled: false };
  let rejectWrite!: (reason: Error) => void;
  const pending = new Promise((_resolve, reject) => {
    rejectWrite = reject;
  });
  scheduler.notifySuccess("RENDER_SUCCESS", original);
  try {
    const { invoke } = await setup((args) => {
      args[16] = { update: vi.fn(() => pending) };
      args[26] = scheduler;
    });
    const result = invoke("preferences:update", { renderDefaults: { postSuccessPower: disabled } });
    const rejection = expect(result).rejects.toThrow("disk full");
    const stateAtRequest = scheduler.status().state;
    rejectWrite(new Error("disk full"));
    await rejection;
    expect(stateAtRequest).toBe("CANCELLED");
    expect(scheduler.status().state).toBe("CANCELLED");
  } finally {
    scheduler.stop();
  }
});
