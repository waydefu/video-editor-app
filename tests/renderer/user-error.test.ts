import { describe, expect, it } from "vitest";
import { formatUserError, userErrorMessage } from "../../src/renderer/user-error";

describe("formatUserError", () => {
  it("strips Electron IPC and Error prefixes", () => {
    expect(
      formatUserError(new Error("Error invoking remote method 'project:save': Error: 專案檔案已損毀")).message,
    ).toBe("專案檔案已損毀");
    expect(formatUserError(new Error("Error: Error: boom")).message).toBe("boom");
    expect(formatUserError("Error: plain").message).toBe("plain");
  });

  it("maps technical errors to Chinese messages and keeps original details", () => {
    const enoent = formatUserError(
      new Error("Error invoking remote method 'x': Error: ENOENT: no such file, open 'C:\\a.mp4'"),
    );
    expect(enoent.message).toContain("找不到檔案");
    expect(enoent.details).toContain("ENOENT");
    expect(formatUserError(new Error("EACCES: permission denied")).message).toContain("沒有權限");
    expect(formatUserError(new Error("EPERM: operation not permitted")).message).toContain("沒有權限");
    expect(formatUserError(new Error("ENOSPC: no space left on device")).message).toContain("磁碟空間不足");
    expect(formatUserError(new Error("EBUSY: resource busy or locked")).message).toContain("正被其他程式使用");
    expect(formatUserError(new Error("Request timed out")).message).toContain("逾時");
  });

  it("maps AbortError to a cancel message", () => {
    const abort = new Error("The operation was aborted");
    abort.name = "AbortError";
    expect(formatUserError(abort).message).toContain("取消");
  });

  it("keeps existing Chinese messages and handles non-errors", () => {
    expect(userErrorMessage(new Error("字幕檔不存在"))).toBe("字幕檔不存在");
    expect(userErrorMessage(42)).toBe("42");
    expect(userErrorMessage("")).toBe("發生未知錯誤。請重試。");
  });
});
