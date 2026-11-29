import { afterEach, describe, expect, it, vi } from "vitest";
import { MediaProbe } from "../src/main/services/media-probe";

const mock = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../src/main/services/process-runner", () => ({ runProcess: mock.run }));
afterEach(() => {
  vi.restoreAllMocks();
  mock.run.mockReset();
});

describe("metadata probe deadline", () => {
  it("reports a stalled probe as a retryable failure, not an unlimited wait", async () => {
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    mock.run.mockImplementation(async (_executable, _args, signal: AbortSignal) => {
      expect(signal.aborted).toBe(true);
      throw new DOMException("cancelled", "AbortError");
    });
    await expect(new MediaProbe().probe("fixture.mp4")).rejects.toThrow(/讀取逾時/);
  });
  it("keeps explicit user cancellation distinct from the timeout", async () => {
    mock.run.mockRejectedValue(new DOMException("cancelled", "AbortError"));
    await expect(new MediaProbe().probe("fixture.mp4", AbortSignal.abort())).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});
