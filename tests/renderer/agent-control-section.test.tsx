// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AgentControlSection } from "../../src/renderer/components/AgentControlSection";
import type { AgentControlStatus, AppApi } from "../../src/shared/domain";

afterEach(cleanup);

const off: AgentControlStatus = {
  enabled: false,
  launcherPath: "C:\\a\\scenerywalker.cmd",
  mcpConfig: "{}",
  recent: [],
};

it("is off until switched on, then shows the setup text and what agents did", async () => {
  let push: (status: AgentControlStatus) => void = () => {};
  const setAgentControlEnabled = vi.fn(async (enabled: boolean) => ({ ...off, enabled }));
  window.sourceApp = {
    getAgentControlStatus: async () => off,
    setAgentControlEnabled,
    onAgentControlStatus: (callback) => {
      push = callback;
      return () => {};
    },
  } as Partial<AppApi> as AppApi;
  render(<AgentControlSection />);

  const toggle = await screen.findByRole("checkbox", { name: /讓這台電腦的 AI 代理操作/ });
  expect((toggle as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByText(off.launcherPath)).toBeNull();

  fireEvent.click(toggle);
  expect(await screen.findByText(off.launcherPath)).toBeTruthy();
  expect(setAgentControlEnabled).toHaveBeenCalledWith(true);
  expect(screen.getByRole("button", { name: "複製 MCP 設定" })).toBeTruthy();

  push({
    ...off,
    enabled: true,
    recent: [{ at: "2026-12-22T05:00:00.000Z", caller: "AGENT", title: "把片段移出影片", error: "找不到來源項目。" }],
  });
  expect(await screen.findByText(/沒有完成：找不到來源項目/)).toBeTruthy();
});
