import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectStore } from "../src/main/services/project-store";
import { registerIpc } from "../src/main/ipc";
import { PostSuccessPowerScheduler } from "../src/main/services/post-success-power";

/**
 * M2-03 (#57): main-process concat job lifecycle through the real IPC handlers with mocked collaborators.
 * The resume path is used because it reaches RUNNING without touching disk or ffmpeg.
 */
const mock = vi.hoisted(() => ({ handlers: new Map<string, Function>(), root: "" }));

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
  dialog: {},
  ipcMain: { handle: (channel: string, listener: Function) => mock.handlers.set(channel, listener) },
}));

const roots: string[] = [];
const schedulers: PostSuccessPowerScheduler[] = [];

afterEach(async () => {
  mock.handlers.clear();
  schedulers.splice(0).forEach((scheduler) => scheduler.stop());
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const POWER_ON = { enabled: true, trigger: "RENDER_SUCCESS", action: "SHUTDOWN" };
type ProgressFn = (progress: unknown) => void;

/** A fake renderer whose resume() is held until the test finishes it; it honours the abort signal like the real one. */
function fakeRenderer() {
  const runs: Array<{
    signal: AbortSignal;
    onProgress: ProgressFn;
    finish: (result: unknown) => void;
    fail: (error: Error) => void;
  }> = [];
  const resume = vi.fn(
    (_id: string, signal: AbortSignal, onProgress: ProgressFn) =>
      new Promise((resolve, reject) => {
        runs.push({ signal, onProgress, finish: resolve, fail: reject });
        signal.addEventListener("abort", () => reject(new DOMException("render aborted", "AbortError")), {
          once: true,
        });
      }),
  );
  const renderer = {
    analyzeResumeStorage: vi.fn(async () => ({ canResumeWithoutCleanup: true })),
    getResumeOffer: vi.fn(async () => ({ mode: "NORMAL", checkpointId: "abcdef01" })),
    resume,
  };
  return { renderer, runs, resume };
}

async function setup(renderer: unknown) {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-ipc-job-"));
  roots.push(root);
  mock.root = root;
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const scheduler = new PostSuccessPowerScheduler({ executor: vi.fn(async () => undefined) });
  schedulers.push(scheduler);
  let guards = 0;
  const powerGuard = {
    acquire: vi.fn(() => {
      guards += 1;
      let released = false;
      return () => {
        if (!released) guards -= 1;
        released = true;
      };
    }),
    get isActive() {
      return guards > 0;
    },
  };
  let remote: { startPrepared: Function; resumeCheckpoint: Function; cancel: Function } | undefined;
  const commands = {
    setHandlers: (handlers: typeof remote) => void (remote = handlers),
    resetProject: () => {},
    setProjectName: () => {},
    markStarting: vi.fn(),
    markResuming: vi.fn(),
    markTerminal: vi.fn(),
    markFailed: vi.fn(),
    updateProgress: vi.fn(),
  };
  const args: any[] = new Array(27).fill({});
  args[0] = store;
  args[3] = renderer;
  args[15] = { registerRender: async () => ({ identityState: "VERIFIED" }) };
  args[16] = {
    getLastDirectory: () => root,
    rememberDirectory: async () => {},
    snapshot: () => ({ renderDefaults: { postSuccessPower: POWER_ON } }),
  };
  args[20] = powerGuard;
  args[24] = commands;
  args[25] = { setStatusListener: () => {}, setPhoneBackend: () => {}, projectChanged: () => {} };
  args[26] = scheduler;
  const gates = registerIpc(...(args as Parameters<typeof registerIpc>));
  const invoke = (name: string, ...a: unknown[]) =>
    mock.handlers.get(name)!({ sender: { once: () => {}, removeListener: () => {}, isDestroyed: () => false } }, ...a);
  return { invoke, commands, scheduler, powerGuard, gates, remote: () => remote! };
}

const startResume = (invoke: (name: string, ...a: unknown[]) => Promise<unknown>) =>
  invoke("concat:resume", "abcdef01").then(
    (value) => ({ ok: value }),
    (error: Error) => ({ error }),
  );

describe("cancel re-entry", () => {
  it("cancels a running job once; a second and a remote cancel are no-ops; the slot is freed afterwards", async () => {
    const { renderer, runs, resume } = fakeRenderer();
    const { invoke, remote, commands } = await setup(renderer);
    const first = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(1));

    await invoke("concat:cancel");
    await invoke("concat:cancel");
    await remote().cancel();
    expect(runs[0].signal.aborted).toBe(true);
    expect(runs[0].signal.reason).toBe("USER_CANCEL");
    expect(((await first) as { error: Error }).error.name).toBe("AbortError");
    expect(commands.markFailed).toHaveBeenCalledTimes(1);

    // Cancel after terminal is a no-op and must not poison the next job.
    await invoke("concat:cancel");
    const second = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    expect(runs[1].signal.aborted).toBe(false);
    runs[1].finish({ cancelled: false, outputPath: "out.mp4" });
    expect(await second).toEqual({ ok: { cancelled: false, outputPath: "out.mp4" } });
    expect(resume).toHaveBeenCalledTimes(2);
  });

  it("cancel when no job exists does nothing", async () => {
    const { renderer } = fakeRenderer();
    const { invoke, remote } = await setup(renderer);
    await expect(invoke("concat:cancel")).resolves.toBeUndefined();
    await expect(remote().cancel()).resolves.toBeUndefined();
  });
});

describe("window close, update seal and project switch while a job is live", () => {
  it("blocks close, update seal and project switch during preflight and during the render, then releases", async () => {
    const { renderer, runs } = fakeRenderer();
    let finishStorage!: (value: unknown) => void;
    renderer.analyzeResumeStorage.mockReturnValueOnce(new Promise((resolve) => (finishStorage = resolve)) as never);
    const { invoke, gates } = await setup(renderer);
    expect(gates.blockingWorkReason()).toBeUndefined();

    const running = startResume(invoke);
    await vi.waitFor(() => expect(renderer.analyzeResumeStorage).toHaveBeenCalled());
    // Preflight: the render admission is held but no render process exists yet.
    expect(gates.blockingWorkReason()).toBe("轉檔準備作業仍在進行中");
    expect(() => gates.sealForUpdate()).toThrow(/作業正在進行/);
    await expect(invoke("project:new")).rejects.toThrow(/作業正在進行/);

    finishStorage({ canResumeWithoutCleanup: true });
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    // RUNNING: the power guard is held.
    expect(gates.blockingWorkReason()).toBe("轉檔仍在進行中");
    expect(() => gates.sealForUpdate()).toThrow(/作業正在進行/);
    await expect(invoke("project:new")).rejects.toThrow(/作業正在進行/);

    runs[0].finish({ cancelled: false, outputPath: "out.mp4" });
    await running;
    expect(gates.blockingWorkReason({ ignoreRenderAdmission: true })).toBeUndefined();
    const release = gates.sealForUpdate();
    // While sealed no new render may start.
    expect(((await startResume(invoke)) as { error: Error }).error.message).toContain("正在安全切換版本");
    release();
  });

  it("a cancelled job releases the close/update/project gates", async () => {
    const { renderer, runs } = fakeRenderer();
    const { invoke, gates } = await setup(renderer);
    const running = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    await invoke("concat:cancel");
    await running;
    expect(gates.blockingWorkReason()).toBeUndefined();
    gates.sealForUpdate()();
  });

  it("refuses a second render, and the busy message is unchanged", async () => {
    const { renderer, runs } = fakeRenderer();
    const { invoke } = await setup(renderer);
    const running = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    const second = (await startResume(invoke)) as { error: Error };
    expect(second.error.message).toBe("已有轉檔或資源作業正在進行，請等待完成。");
    await expect(invoke("render-temp:validate", "x")).rejects.toThrow(/轉檔進行中/);
    runs[0].finish({ cancelled: false, outputPath: "out.mp4" });
    await running;
  });
});

describe("power countdown", () => {
  it("a successful job schedules the countdown; a new job cancels it before it starts", async () => {
    const { renderer, runs } = fakeRenderer();
    const { invoke, scheduler } = await setup(renderer);
    const first = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    runs[0].finish({ cancelled: false, outputPath: "out.mp4" });
    await first;
    expect(scheduler.status().state).toBe("SCHEDULED");

    const second = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    expect(scheduler.status().state).toBe("CANCELLED");
    await invoke("concat:cancel");
    await second;
    expect(scheduler.status().state).toBe("CANCELLED");
  });

  it("a cancelled result, a user-cancelled job and a failed job never schedule the countdown", async () => {
    const { renderer, runs } = fakeRenderer();
    const { invoke, scheduler } = await setup(renderer);

    const cancelledResult = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    runs[0].finish({ cancelled: true, outputPath: "partial.mp4" });
    await cancelledResult;
    expect(scheduler.status().state).toBe("IDLE");

    const aborted = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    await invoke("concat:cancel");
    await aborted;
    expect(scheduler.status().state).toBe("IDLE");

    const failed = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(3));
    runs[2].fail(new Error("ffmpeg crashed"));
    expect(((await failed) as { error: Error }).error.message).toBe("ffmpeg crashed");
    expect(scheduler.status().state).toBe("IDLE");
  });
});

describe("remote commands", () => {
  it("remote resume and remote cancel use the same job path as the IPC handlers", async () => {
    const { renderer, runs } = fakeRenderer();
    const { invoke, remote, commands } = await setup(renderer);
    const resumed = remote().resumeCheckpoint();
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    expect(commands.markResuming).toHaveBeenCalledWith("NORMAL");
    // The IPC path sees the same live job: a second start is refused.
    expect(((await startResume(invoke)) as { error: Error }).error.message).toContain("已有轉檔或資源作業正在進行");
    await remote().cancel();
    await remote().cancel();
    expect(runs[0].signal.aborted).toBe(true);
    await expect(resumed).rejects.toMatchObject({ name: "AbortError" });
    expect(commands.markFailed).toHaveBeenCalledTimes(1);
  });
});

describe("late events", () => {
  it("drops progress from a finished job and from an older generation", async () => {
    const { renderer, runs } = fakeRenderer();
    const { invoke, commands } = await setup(renderer);
    const first = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    runs[0].onProgress({ percent: 10, phase: "RENDER" });
    expect(commands.updateProgress).toHaveBeenCalledTimes(1);
    await invoke("concat:cancel");
    await first;

    // Late event after the job ended, with no job running.
    runs[0].onProgress({ percent: 99, phase: "RENDER" });
    expect(commands.updateProgress).toHaveBeenCalledTimes(1);

    // Late event from generation 1 while generation 2 is live.
    const second = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    runs[0].onProgress({ percent: 98, phase: "RENDER" });
    expect(commands.updateProgress).toHaveBeenCalledTimes(1);
    runs[1].onProgress({ percent: 5, phase: "RENDER" });
    expect(commands.updateProgress).toHaveBeenCalledTimes(2);
    expect(commands.updateProgress).toHaveBeenLastCalledWith({ percent: 5, phase: "RENDER" });
    runs[1].finish({ cancelled: false, outputPath: "out.mp4" });
    await second;
  });

  it("a late completion of a cancelled job still frees the slot exactly once", async () => {
    const { renderer, runs } = fakeRenderer();
    const { invoke, commands } = await setup(renderer);
    const running = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    await invoke("concat:cancel");
    await running;
    // The renderer settles again after the job is terminal; nothing may fire twice.
    runs[0].finish({ cancelled: false, outputPath: "late.mp4" });
    expect(commands.markTerminal).not.toHaveBeenCalled();
    expect(commands.markFailed).toHaveBeenCalledTimes(1);
    const next = startResume(invoke);
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    runs[1].finish({ cancelled: false, outputPath: "out.mp4" });
    await next;
  });
});
