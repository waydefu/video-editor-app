// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UpdateCenter } from "../../src/renderer/components/UpdateCenter";
import type { AppUpdateStatus } from "../../src/shared/domain";

afterEach(() => {
  cleanup();
  delete (window as unknown as { sourceApp?: unknown }).sourceApp;
});

describe("UpdateCenter", () => {
  it("keeps the prepare button after checking again while a verified package is READY", async () => {
    const ready: AppUpdateStatus = {
      state: "READY",
      currentVersion: "0.88.0",
      latestVersion: "0.89.0",
      message: "更新套件已下載及驗證，可在完成工作後手動切換。",
    };
    const checkAppUpdate = vi.fn(async () => ready);
    (window as unknown as { sourceApp: unknown }).sourceApp = { checkAppUpdate };
    render(<UpdateCenter version="0.88.0" />);
    fireEvent.click(screen.getByRole("button", { name: "軟體版本 0.88.0" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "準備新版並檢查啟動" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "檢查更新" }));
    await waitFor(() => expect(checkAppUpdate).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "準備新版並檢查啟動" })).toBeTruthy());
  });

  it("opens the dialog outside a backdrop-filter ancestor such as the top bar", async () => {
    (window as unknown as { sourceApp: unknown }).sourceApp = {
      checkAppUpdate: vi.fn(async () => ({ state: "CURRENT", currentVersion: "0.88.0", message: "已是最新版。" })),
    };
    render(
      <header className="topbar">
        <UpdateCenter version="0.88.0" />
      </header>,
    );
    fireEvent.click(screen.getByRole("button", { name: "軟體版本 0.88.0" }));
    const dialog = await screen.findByRole("dialog", { name: "版本與更新" });
    expect(dialog.closest(".topbar")).toBeNull();
    expect(dialog.parentElement?.parentElement).toBe(document.body);
    fireEvent.click(screen.getByRole("button", { name: "關閉" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
