import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  exposed: undefined as Record<string, any> | undefined,
  listeners: new Map<string, Set<Function>>(),
  removeAllListeners: vi.fn(),
}));

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: (_name: string, api: Record<string, any>) => (mock.exposed = api) },
  ipcRenderer: {
    invoke: vi.fn(),
    send: vi.fn(),
    on: (channel: string, listener: Function) => {
      if (!mock.listeners.has(channel)) mock.listeners.set(channel, new Set());
      mock.listeners.get(channel)!.add(listener);
    },
    removeListener: (channel: string, listener: Function) => mock.listeners.get(channel)?.delete(listener),
    removeAllListeners: mock.removeAllListeners,
  },
}));

const subscriptions: Array<[string, string]> = [
  ["onImportProgress", "import:progress"],
  ["onProjectChanged", "project:changed"],
  ["onAppCloseRequested", "app:close-requested"],
  ["onAiAnalysisProgress", "ai:analysis-progress"],
  ["onIntroAnalysisProgress", "intro:analysis-progress"],
  ["onYoutubeUploadProgress", "youtube:upload-progress"],
  ["onRemoteControlStatus", "remote-control:status"],
  ["onPostSuccessPowerStatus", "power-action:status"],
  ["onPublishProgress", "publish:progress"],
  ["onSubtitleAiCheckProgress", "subtitle:ai-check:progress"],
  ["onSubtitleVisualAnalysisProgress", "subtitle:visual-job:progress"],
  ["onConcatProgress", "concat:progress"],
  ["onSubtitlePreviewProgress", "subtitle:preview-progress"],
  ["onBackgroundJobs", "background:jobs"],
];

describe("preload event subscriptions", () => {
  beforeEach(async () => {
    mock.listeners.clear();
    mock.removeAllListeners.mockClear();
    vi.resetModules();
    await import("../src/main/preload");
  });

  it.each(subscriptions)("%s returns an unsubscribe that removes only its own listener", (method, channel) => {
    const api = mock.exposed!;
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = api[method](first);
    api[method](second);
    expect(typeof offFirst).toBe("function");
    expect(mock.listeners.get(channel)!.size).toBe(2);

    // Deliver as Electron does: (event, ...payload).
    for (const listener of mock.listeners.get(channel)!) listener({}, { payload: 1 });
    expect(first).toHaveBeenCalledWith({ payload: 1 });
    expect(second).toHaveBeenCalledWith({ payload: 1 });

    offFirst();
    expect(mock.listeners.get(channel)!.size).toBe(1);
    for (const listener of mock.listeners.get(channel)!) listener({}, { payload: 2 });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
    expect(mock.removeAllListeners).not.toHaveBeenCalled();
  });
});
