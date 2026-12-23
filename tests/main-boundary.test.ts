import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { IpcTrust } from "../src/main/services/ipc-trust";
import { isAllowedPermission } from "../src/main/services/permission-policy";
import { parseDevServerUrl, resolveRuntimeEnv } from "../src/main/services/runtime-env";
import { DEV_CONNECT_SOURCES, injectDevCsp } from "../src/shared/dev-csp";

describe("dev server URL", () => {
  it("accepts only loopback http origins with an explicit port", () => {
    expect(parseDevServerUrl("http://127.0.0.1:5173")).toBe("http://127.0.0.1:5173/");
    expect(parseDevServerUrl("http://localhost:3000/")).toBe("http://localhost:3000/");
    for (const value of [
      undefined,
      "",
      "https://127.0.0.1:5173",
      "http://127.0.0.1",
      "http://example.com:5173",
      "http://127.0.0.1.evil.com:5173",
      "http://user:pw@127.0.0.1:5173",
      "http://[::1]:5173",
      "http://0.0.0.0:5173",
      "file:///C:/evil.html",
      "javascript:alert(1)",
      "not a url",
    ])
      expect(parseDevServerUrl(value), String(value)).toBeUndefined();
  });
});

describe("runtime environment hooks", () => {
  const everything = {
    VITE_DEV_SERVER_URL: "http://127.0.0.1:5173",
    APP_SMOKE_TEST: "1",
    APP_SMOKE_MARKER_PATH: "/tmp/marker",
    APP_TEST_USER_DATA_PATH: "/tmp/profile",
    APP_SCREENSHOT_PATH: "/tmp/shot.png",
    APP_SUBTITLE_UI_QA: "1",
    APP_SUBTITLE_REVIEW_QA: "ui",
    APP_AI_DIAGNOSTIC: "1",
  } as NodeJS.ProcessEnv;

  it("honours every hook in an unpackaged build", () => {
    expect(resolveRuntimeEnv(everything, false)).toMatchObject({
      devServerUrl: "http://127.0.0.1:5173/",
      smoke: true,
      smokeMarkerPath: "/tmp/marker",
      screenshotPath: "/tmp/shot.png",
      subtitleUiQa: true,
      subtitleReviewQa: true,
      aiDiagnostic: true,
      testUserDataPath: "/tmp/profile",
    });
  });

  it("in a packaged build keeps only the smoke-test trio and ignores the dev server and QA hooks", () => {
    const resolved = resolveRuntimeEnv(everything, true);
    expect(resolved).toEqual({
      smoke: true,
      smokeMarkerPath: "/tmp/marker",
      testUserDataPath: "/tmp/profile",
      subtitleUiQa: false,
      subtitleReviewQa: false,
      aiDiagnostic: false,
    });
    expect(resolved.devServerUrl).toBeUndefined();
    expect(resolved.screenshotPath).toBeUndefined();
  });

  it("in a packaged build does not redirect the profile unless the smoke flag is present", () => {
    const resolved = resolveRuntimeEnv({ APP_TEST_USER_DATA_PATH: "/tmp/profile", APP_AI_DIAGNOSTIC: "1" }, true);
    expect(resolved.testUserDataPath).toBeUndefined();
    expect(resolved.smoke).toBe(false);
    expect(resolved.aiDiagnostic).toBe(false);
  });
});

describe("permission policy", () => {
  it("allows only microphone capture and fullscreen, for the main window", () => {
    expect(isAllowedPermission(true, "media", ["audio"])).toBe(true);
    expect(isAllowedPermission(false, "media", ["audio"])).toBe(false);
    expect(isAllowedPermission(true, "media", ["audio", "video"])).toBe(false);
    expect(isAllowedPermission(true, "media", ["video"])).toBe(false);
    expect(isAllowedPermission(true, "media", [])).toBe(false);
    expect(isAllowedPermission(true, "fullscreen", undefined)).toBe(true);
    expect(isAllowedPermission(false, "fullscreen", undefined)).toBe(false);
    for (const permission of ["geolocation", "notifications", "clipboard-read", "midi", "openExternal"])
      expect(isAllowedPermission(true, permission, ["audio"])).toBe(false);
  });
});

describe("IPC sender validation", () => {
  const entry = "file:///C:/App/dist/index.html";
  const mainFrame = { url: entry, processId: 1, routingId: 2 };
  const trusted = () => {
    const trust = new IpcTrust();
    trust.configure(entry, false);
    trust.registerWebContents({ id: 7, once: vi.fn() });
    return trust;
  };
  const event = (overrides: Record<string, unknown> = {}) => ({
    sender: { id: 7, mainFrame },
    senderFrame: mainFrame,
    ...overrides,
  });

  it("accepts the main frame of a registered window at the trusted entry URL", () => {
    expect(trusted().isTrusted(event())).toBe(true);
    expect(trusted().isTrusted(event({ senderFrame: { ...mainFrame, url: entry + "#settings" } }))).toBe(true);
  });

  it("rejects unregistered windows, subframes, other URLs and missing frames", () => {
    const trust = trusted();
    expect(trust.isTrusted(event({ sender: { id: 8, mainFrame } }))).toBe(false);
    expect(trust.isTrusted(event({ senderFrame: { url: entry, processId: 1, routingId: 99 } }))).toBe(false);
    expect(trust.isTrusted(event({ senderFrame: { ...mainFrame, url: "https://evil.example/" } }))).toBe(false);
    expect(trust.isTrusted(event({ senderFrame: { ...mainFrame, url: "file:///C:/other.html" } }))).toBe(false);
    expect(trust.isTrusted(event({ senderFrame: null }))).toBe(false);
    expect(new IpcTrust().isTrusted(event())).toBe(false);
  });

  it("forgets a window once it is destroyed", () => {
    const trust = new IpcTrust();
    trust.configure(entry, false);
    let destroyed = () => {};
    trust.registerWebContents({ id: 7, once: (_name, listener) => void (destroyed = listener) });
    expect(trust.isTrusted(event())).toBe(true);
    destroyed();
    expect(trust.isTrusted(event())).toBe(false);
  });

  it("guards handle listeners by throwing and on listeners by dropping the message", () => {
    const trust = trusted();
    const handler = vi.fn((_event: unknown, _arg: number) => "ok");
    const guardedHandle = trust.guardHandle(handler);
    expect(guardedHandle(event(), 1)).toBe("ok");
    expect(() => guardedHandle(event({ senderFrame: { ...mainFrame, url: "https://evil.example/" } }), 1)).toThrow();
    expect(handler).toHaveBeenCalledTimes(1);

    const listener = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const guardedOn = trust.guardOn("app:confirm-close", listener);
    guardedOn(event());
    guardedOn(event({ sender: { id: 99, mainFrame } }));
    expect(listener).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("content security policy", () => {
  const html = readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

  it("ships a production CSP with the extra restrictions and no dev-server hosts", () => {
    for (const directive of ["object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'"])
      expect(html).toContain(directive);
    expect(html).not.toContain("5173");
    expect(html).toContain("connect-src 'self';");
  });

  it("adds the dev-server hosts only through the dev transform", () => {
    const dev = injectDevCsp(html);
    expect(dev).toContain(`connect-src 'self' ${DEV_CONNECT_SOURCES}`);
    expect(dev).toContain("object-src 'none'");
  });
});
