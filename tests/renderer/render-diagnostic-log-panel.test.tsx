// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OutputHistoryModal } from "../../src/renderer/components/OutputHistoryModal";
import { RenderDiagnosticLogPanel } from "../../src/renderer/components/RenderDiagnosticLogPanel";
import type { RenderDiagnosticLogSnapshot } from "../../src/shared/domain";

const TITLE = "最近一次轉檔診斷紀錄";

const failed: RenderDiagnosticLogSnapshot = {
  fileName: "job.diagnostics.ndjson",
  updatedAt: "2026-01-01T00:00:00.000Z",
  outcome: "FAILED",
  totalEvents: 5,
  hiddenEvents: 300,
  events: [
    { at: "2026-01-01T00:00:01.000Z", event: "SOMETHING_NEW", detail: "" },
    { at: "2026-01-01T00:00:02.000Z", event: "RENDER_FAILED", detail: '{"error":"clip.mp4: No such file"}' },
  ],
};

function install(getLatestConcatDiagnosticLog?: () => Promise<RenderDiagnosticLogSnapshot | undefined>) {
  Object.defineProperty(window, "sourceApp", {
    configurable: true,
    value: {
      getPreviewOutputHistory: vi.fn(async () => ({ schemaVersion: 1, outputs: [] })),
      ...(getLatestConcatDiagnosticLog ? { getLatestConcatDiagnosticLog } : {}),
    },
  });
}

afterEach(cleanup);

describe("RenderDiagnosticLogPanel", () => {
  it("reads the log only when opened and shows the outcome with the newest event first", async () => {
    const read = vi.fn(async () => failed);
    install(read);
    render(<RenderDiagnosticLogPanel />);
    expect(screen.getByText(TITLE).closest("details")).not.toHaveAttribute("open");
    expect(read).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText(TITLE));
    expect(await screen.findByText("失敗")).toBeInTheDocument();
    const items = within(screen.getByRole("list", { name: "轉檔診斷事件" })).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("轉檔失敗");
    expect(items[0]).toHaveTextContent("clip.mp4: No such file");
    expect(items[1]).toHaveTextContent("SOMETHING_NEW");
    expect(screen.getByText(/共 5 筆，只顯示最新 2 筆；另有 300 筆資源監測紀錄未顯示/)).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads again on request and says when reading fails or no log exists", async () => {
    const read = vi
      .fn<() => Promise<RenderDiagnosticLogSnapshot | undefined>>()
      .mockResolvedValueOnce(failed)
      .mockRejectedValueOnce(new Error("busy"))
      .mockResolvedValueOnce(undefined);
    install(read);
    render(<RenderDiagnosticLogPanel />);
    fireEvent.click(screen.getByText(TITLE));
    await screen.findByText("失敗");

    fireEvent.click(screen.getByRole("button", { name: "重新讀取" }));
    expect(await screen.findByText(/無法讀取轉檔診斷紀錄/)).toBeInTheDocument();
    expect(screen.queryByText("失敗")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "重新讀取" }));
    expect(await screen.findByText("尚無轉檔診斷紀錄。")).toBeInTheDocument();
  });

  it("is closed at the bottom of the outputs page, also without the reader in the app bridge", async () => {
    install();
    const { container } = render(<OutputHistoryModal />);
    await screen.findByText("尚無預覽成品紀錄");
    const panel = screen.getByText(TITLE).closest("details")!;
    expect(panel).not.toHaveAttribute("open");
    expect(container.querySelector(".output-grid-panel")!.nextElementSibling).toBe(panel);
    fireEvent.click(screen.getByText(TITLE));
    await waitFor(() => expect(screen.getByText("尚無轉檔診斷紀錄。")).toBeInTheDocument());
  });
});
