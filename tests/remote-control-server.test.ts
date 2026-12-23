import { request as httpRequest, type ClientRequest, type IncomingMessage } from "node:http";
import { Script } from "node:vm";
import QRCode from "qrcode";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConcatRenderRequest, ConcatRenderResult } from "../src/shared/domain";
import {
  isPrivateLanAddress,
  RemoteControlServer,
  remoteListenAddresses,
} from "../src/main/services/remote-control-server";
import { RenderCommandState } from "../src/main/services/render-command-state";

const running: RemoteControlServer[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.stop()));
});

async function paired(server: RemoteControlServer) {
  const status = await server.start();
  running.push(server);
  const pairing = new URL(status.pairingUrl!);
  const pairToken = pairing.hash.slice("#pair=".length);
  pairing.hash = "";
  const origin = pairing.origin;
  const response = await fetch(new URL("/api/pair", origin), {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ token: decodeURIComponent(pairToken) }),
  });
  const body = (await response.json()) as { csrfToken: string };
  const setCookie = response.headers.get("set-cookie")!;
  return { origin, cookie: setCookie.split(";")[0], setCookie, csrf: body.csrfToken, pairToken };
}

async function firstSseSnapshot(origin: string, headers: Record<string, string>) {
  const abort = new AbortController();
  const response = await fetch(new URL("/api/events", origin), { headers, signal: abort.signal });
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let packet = "";
  while (!packet.includes("\n\n")) {
    const next = await reader.read();
    if (next.done) throw new Error("SSE ended before the initial snapshot.");
    packet += decoder.decode(next.value, { stream: true });
  }
  await reader.cancel();
  abort.abort();
  const id = Number(/^id:\s*(\d+)/m.exec(packet)?.[1]);
  const payload = /^data:(.+)$/m.exec(packet)?.[1];
  return { id, snapshot: JSON.parse(payload!) as { revision: number; projectName: string } };
}

describe("RemoteControlServer", () => {
  it("accepts the home network and Tailscale, but no public address", () => {
    expect(["192.168.1.8", "100.64.0.1", "100.127.9.9"].every(isPrivateLanAddress)).toBe(true);
    expect(["100.63.0.1", "100.128.0.1", "8.8.8.8"].some(isPrivateLanAddress)).toBe(false);
    expect(remoteListenAddresses(["192.168.1.8", "10.0.0.2", "100.101.1.1"])).toEqual(["192.168.1.8", "100.101.1.1"]);
    expect(remoteListenAddresses(["100.101.1.1"])).toEqual(["100.101.1.1"]);
  });

  it("listens on the second address with its own QR code and closes both on stop", async () => {
    const server = new RemoteControlServer(new RenderCommandState("P"), () => ["127.0.0.1", "127.0.0.2"]);
    running.push(server);
    const status = await server.start();
    expect(status.addresses).toEqual(["127.0.0.1", "127.0.0.2"]);
    expect(status.outsideQrDataUrl).toMatch(/^data:image/);
    expect(status.outsideQrDataUrl).not.toBe(status.qrDataUrl);
    const page = `http://127.0.0.2:${status.port}/`;
    expect((await fetch(page)).status).toBe(200);
    await server.stop();
    await expect(fetch(page)).rejects.toThrow();
  });

  it("keeps the home address when the second one cannot be used", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // TEST-NET address: never assigned to this machine.
    const server = new RemoteControlServer(new RenderCommandState("P"), () => ["127.0.0.1", "192.0.2.1"]);
    running.push(server);
    const status = await server.start();
    expect(status).toMatchObject({ enabled: true, addresses: ["127.0.0.1"], outsideQrDataUrl: undefined });
    warn.mockRestore();
  });

  it("does not sign out a phone that keeps the progress page open for longer than thirty minutes", async () => {
    const server = new RemoteControlServer(new RenderCommandState("P"));
    const auth = await paired(server);
    const headers = { Origin: auth.origin, Cookie: auth.cookie, "X-Scenery-CSRF": auth.csrf };
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      const abort = new AbortController();
      const events = await fetch(new URL("/api/events", auth.origin), { headers, signal: abort.signal });
      expect(events.status).toBe(200);
      await vi.advanceTimersByTimeAsync(45 * 60_000);
      expect((await fetch(new URL("/api/state", auth.origin), { headers })).status).toBe(200);
      abort.abort();
      await vi.advanceTimersByTimeAsync(8 * 60 * 60_000);
      expect((await fetch(new URL("/api/state", auth.origin), { headers })).status).toBe(401);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cleans up a listener if pairing initialization fails and permits retry", async () => {
    const server = new RemoteControlServer(new RenderCommandState("Retry Project"));
    const rotate = vi.spyOn(QRCode, "toDataURL").mockRejectedValueOnce(new Error("QR generation failed"));
    await expect(server.start()).rejects.toThrow("QR generation failed");
    expect(server.status().enabled).toBe(false);
    expect(server.status().port).toBeUndefined();
    rotate.mockRestore();
    const status = await server.start();
    running.push(server);
    expect(status.enabled).toBe(true);
    expect(status.pairingUrl).toMatch(/^http:\/\//);
  });

  it("uses one-time fragment pairing, HttpOnly Strict cookie, CSRF and exact LAN host/origin", async () => {
    const state = new RenderCommandState("LAN Project");
    const server = new RemoteControlServer(state);
    const auth = await paired(server);
    expect(auth.setCookie).toContain("HttpOnly");
    expect(auth.setCookie).toContain("SameSite=Strict");
    expect(server.status().pairingUrl).toBeUndefined();
    const page = await fetch(new URL("/", auth.origin));
    const cookieHeader = page.headers.get("set-cookie");
    expect(await page.text()).toMatch(/data-command="start" disabled/);
    const script = await fetch(new URL("/app.js", auth.origin));
    expect(script.ok).toBe(true);
    const source = await script.text();
    expect(() => new Script(source)).not.toThrow();
    expect(cookieHeader).toBeNull();
    const denied = await fetch(new URL("/api/state", auth.origin), {
      headers: { Cookie: auth.cookie, Origin: auth.origin },
    });
    expect(denied.status).toBe(401);
    const accepted = await fetch(new URL("/api/state", auth.origin), {
      headers: { Cookie: auth.cookie, Origin: auth.origin, "X-Scenery-CSRF": auth.csrf },
    });
    expect(accepted.status).toBe(200);
    const replay = await fetch(new URL("/api/pair", auth.origin), {
      method: "POST",
      headers: { Origin: auth.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ token: auth.pairToken }),
    });
    expect(replay.status).toBe(401);
  });

  it("requires a server-issued second-stage nonce for cancel and disconnect does not cancel render", async () => {
    const state = new RenderCommandState("LAN Project");
    const cancel = vi.fn(async () => undefined);
    state.setHandlers({
      startPrepared: async () => {
        throw new Error("unused");
      },
      resumeCheckpoint: async () => {
        throw new Error("unused");
      },
      cancel,
    });
    const request = {
      outputToken: "x",
      orderedAssetIds: ["a".repeat(64)],
      transitionSeconds: 0.3,
      resolution: "1080P",
    } as ConcatRenderRequest;
    state.markStarting(request);
    const server = new RemoteControlServer(state);
    const auth = await paired(server);
    const headers = {
      Cookie: auth.cookie,
      Origin: auth.origin,
      "X-Scenery-CSRF": auth.csrf,
      "Content-Type": "application/json",
    };
    const direct = await fetch(new URL("/api/command/cancel", auth.origin), {
      method: "POST",
      headers,
      body: JSON.stringify({ confirmation: "CANCEL", expectedJobGeneration: state.currentJobGeneration() }),
    });
    expect(direct.status).toBe(409);
    const intentResponse = await fetch(new URL("/api/command/cancel-intent", auth.origin), {
      method: "POST",
      headers,
      body: JSON.stringify({ expectedJobGeneration: state.currentJobGeneration() }),
    });
    const intent = (await intentResponse.json()) as { cancelNonce: string };
    const confirmed = await fetch(new URL("/api/command/cancel", auth.origin), {
      method: "POST",
      headers,
      body: JSON.stringify({
        confirmation: "CANCEL",
        cancelNonce: intent.cancelNonce,
        expectedJobGeneration: state.currentJobGeneration(),
      }),
    });
    expect(confirmed.status).toBe(202);
    expect(cancel).toHaveBeenCalledOnce();
    const nonceReplay = await fetch(new URL("/api/command/cancel", auth.origin), {
      method: "POST",
      headers,
      body: JSON.stringify({
        confirmation: "CANCEL",
        cancelNonce: intent.cancelNonce,
        expectedJobGeneration: state.currentJobGeneration(),
      }),
    });
    expect(nonceReplay.status).toBe(409);
    expect(cancel).toHaveBeenCalledOnce();
    await server.stop();
    running.length = 0;
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("rejects a cancel confirmation issued for a previous render", async () => {
    const state = new RenderCommandState("LAN Project");
    const cancel = vi.fn(async () => undefined);
    state.setHandlers({ startPrepared: vi.fn(), resumeCheckpoint: vi.fn(), cancel });
    const request = { outputToken: "x", resolution: "1080P" } as ConcatRenderRequest;
    state.markStarting(request);
    const auth = await paired(new RemoteControlServer(state));
    const headers = {
      Cookie: auth.cookie,
      Origin: auth.origin,
      "X-Scenery-CSRF": auth.csrf,
      "Content-Type": "application/json",
    };
    const intent = await fetch(new URL("/api/command/cancel-intent", auth.origin), {
      method: "POST",
      headers,
      body: JSON.stringify({ expectedJobGeneration: state.currentJobGeneration() }),
    });
    const { cancelNonce } = (await intent.json()) as { cancelNonce: string };
    state.markStarting(request);
    const response = await fetch(new URL("/api/command/cancel", auth.origin), {
      method: "POST",
      headers,
      body: JSON.stringify({
        confirmation: "CANCEL",
        cancelNonce,
        expectedJobGeneration: state.currentJobGeneration(),
      }),
    });
    expect(response.status).toBe(409);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("rotates pairing and invalidates every prior session across a stop/restart", async () => {
    const state = new RenderCommandState("LAN Project");
    const server = new RemoteControlServer(state);
    const oldAuth = await paired(server);
    await server.stop();
    running.length = 0;
    const restarted = await server.start();
    running.push(server);
    expect(restarted.pairingUrl).toBeTruthy();
    expect(restarted.pairingUrl).not.toContain(encodeURIComponent(oldAuth.pairToken));
    const newOrigin = new URL(restarted.pairingUrl!).origin;
    const oldSession = await fetch(new URL("/api/state", newOrigin), {
      headers: { Cookie: oldAuth.cookie, Origin: newOrigin, "X-Scenery-CSRF": oldAuth.csrf },
    });
    expect(oldSession.status).toBe(401);
    const oldPairing = await fetch(new URL("/api/pair", newOrigin), {
      method: "POST",
      headers: { Origin: newOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ token: oldAuth.pairToken }),
    });
    expect(oldPairing.status).toBe(401);
  });

  it("reconnects SSE with a fresh authoritative snapshot without affecting render state", async () => {
    const state = new RenderCommandState("Initial Project");
    const server = new RemoteControlServer(state);
    const auth = await paired(server);
    const headers = { Cookie: auth.cookie, Origin: auth.origin, "X-Scenery-CSRF": auth.csrf };
    const unauthenticated = await fetch(new URL("/api/events", auth.origin));
    expect(unauthenticated.status).toBe(401);
    const first = await firstSseSnapshot(auth.origin, headers);
    expect(first.snapshot.projectName).toBe("Initial Project");
    state.setProjectName("Reconnected Project");
    const reconnected = await firstSseSnapshot(auth.origin, headers);
    expect(reconnected.id).toBeGreaterThan(first.id);
    expect(reconnected.snapshot).toMatchObject({
      revision: reconnected.id,
      projectName: "Reconnected Project",
    });
    expect(state.snapshot().state).toBe("IDLE");
  });

  it("R2-01: an authenticated command whose body completes after stop is rejected before dispatch", async () => {
    const state = new RenderCommandState("LAN Project");
    const startPrepared = vi.fn(async (): Promise<ConcatRenderResult> => {
      throw new Error("must not dispatch");
    });
    state.setHandlers({ startPrepared, resumeCheckpoint: vi.fn(), cancel: vi.fn() });
    state.prepare(
      {
        outputToken: "x",
        orderedAssetIds: ["a".repeat(64)],
        transitionSeconds: 0.3,
        resolution: "1080P",
      } as ConcatRenderRequest,
      "out.mp4",
    );
    const server = new RemoteControlServer(state);
    const auth = await paired(server);
    const authenticate = vi.spyOn(
      server as unknown as { authenticate: (request: IncomingMessage) => unknown },
      "authenticate",
    );
    const url = new URL(auth.origin);
    let clientRequest!: ClientRequest;
    const responded = new Promise<number | undefined>((resolve, reject) => {
      clientRequest = httpRequest(
        {
          hostname: url.hostname,
          port: url.port,
          path: "/api/command/start",
          method: "POST",
          agent: false,
          headers: {
            Cookie: auth.cookie,
            Origin: auth.origin,
            "X-Scenery-CSRF": auth.csrf,
            "Content-Type": "application/json",
          },
        },
        (response) => {
          response.resume();
          response.on("end", () => resolve(response.statusCode));
        },
      );
      clientRequest.on("error", reject);
    });
    // Headers and the first body chunk arrive; the server has authenticated and awaits the rest of the body.
    clientRequest.write("{");
    await vi.waitFor(() => expect(authenticate).toHaveBeenCalled());
    const stopping = server.stop();
    clientRequest.end("}");
    expect(await responded).toBe(401);
    await stopping;
    expect(startPrepared).not.toHaveBeenCalled();
    expect(state.snapshot().state).toBe("PREPARED");
  });

  it("R2-02: concurrent start calls each receive the complete running status", async () => {
    const server = new RemoteControlServer(new RenderCommandState("LAN Project"));
    running.push(server);
    const [first, second] = await Promise.all([server.start(), server.start()]);
    expect(second.enabled).toBe(true);
    expect(second.port).toBeGreaterThan(0);
    expect(second.port).toBe(first.port);
    expect(second.pairingUrl).toMatch(/^http:\/\//);
    expect(second.qrDataUrl).toMatch(/^data:image\//);
  });

  it("R2-02: a stop issued while start is in flight leaves no phantom server or QR code", async () => {
    const server = new RemoteControlServer(new RenderCommandState("LAN Project"));
    running.push(server);
    await Promise.allSettled([server.start(), server.stop()]);
    expect(server.status()).toMatchObject({
      enabled: false,
      port: undefined,
      pairingUrl: undefined,
      qrDataUrl: undefined,
    });
  });

  it("R2-02: stop does not wait indefinitely for a stalled authenticated body", async () => {
    const server = new RemoteControlServer(new RenderCommandState("LAN Project"));
    const auth = await paired(server);
    const authenticate = vi.spyOn(
      server as unknown as { authenticate: (request: IncomingMessage) => unknown },
      "authenticate",
    );
    const url = new URL(auth.origin);
    const clientRequest = httpRequest({
      hostname: url.hostname,
      port: url.port,
      path: "/api/command/start",
      method: "POST",
      agent: false,
      headers: {
        Cookie: auth.cookie,
        Origin: auth.origin,
        "X-Scenery-CSRF": auth.csrf,
        "Content-Type": "application/json",
      },
    });
    clientRequest.on("error", () => undefined);
    clientRequest.write("{");
    await vi.waitFor(() => expect(authenticate).toHaveBeenCalled());
    await server.stop();
    expect(server.status().enabled).toBe(false);
    clientRequest.destroy();
  });
});
