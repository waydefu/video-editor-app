import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import QRCode from "qrcode";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConcatRenderRequest } from "../src/shared/domain";
import { RemoteControlServer } from "../src/main/services/remote-control-server";
import { RenderCommandState } from "../src/main/services/render-command-state";

// Only transport is mocked. Pairing, token checks, body parsing and dispatch are real.
vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:os")>()),
  networkInterfaces: () => ({}),
}));
vi.mock("node:http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:http")>()),
  createServer: () => {
    const server = new EventEmitter() as EventEmitter & {
      listening: boolean;
      listen: (port: number, host: string, callback: () => void) => void;
      address: () => { port: number };
      close: (callback: () => void) => void;
      closeAllConnections: () => void;
      closeIdleConnections: () => void;
    };
    server.listening = false;
    server.listen = (_port, _host, callback) => {
      queueMicrotask(() => {
        server.listening = true;
        callback();
      });
    };
    server.address = () => ({ port: 43210 });
    server.close = (callback) => {
      server.listening = false;
      queueMicrotask(callback);
    };
    server.closeAllConnections = () => undefined;
    server.closeIdleConnections = () => undefined;
    return server;
  },
}));

const request: ConcatRenderRequest = {
  outputToken: "first",
  orderedAssetIds: ["a".repeat(64)],
  transitionSeconds: 0.3,
  resolution: "1080P",
};
const running: RemoteControlServer[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(running.splice(0).map((server) => server.stop()));
});

function post(server: RemoteControlServer, pathname: string, headers: Record<string, string>, body?: string) {
  const req = Object.assign(new PassThrough(), {
    method: "POST",
    url: pathname,
    headers: { host: "127.0.0.1:43210", origin: "http://127.0.0.1:43210", ...headers },
    socket: { remoteAddress: "127.0.0.1" },
  });
  const response = {
    status: 0,
    body: "",
    headers: {} as Record<string, string>,
    writeHead(status: number, headers: Record<string, string>) {
      this.status = status;
      Object.assign(this.headers, headers);
    },
    setHeader(key: string, value: string) {
      this.headers[key.toLowerCase()] = value;
    },
    end(body: string) {
      this.body = body;
    },
  };
  const complete = (server as unknown as { handle(req: unknown, response: unknown): Promise<void> }).handle(
    req,
    response,
  );
  if (body !== undefined) req.end(body);
  return { req, response, complete };
}

async function start(state = new RenderCommandState("test")) {
  const server = new RemoteControlServer(state);
  running.push(server);
  const status = await server.start();
  expect(status.enabled).toBe(true);
  return { server, state, status };
}

async function pair(server: RemoteControlServer, pairingUrl: string) {
  const token = decodeURIComponent(new URL(pairingUrl).hash.slice("#pair=".length));
  const pairing = post(server, "/api/pair", {}, JSON.stringify({ token }));
  await pairing.complete;
  expect(pairing.response.status).toBe(200);
  return {
    cookie: pairing.response.headers["set-cookie"].split(";")[0],
    "x-scenery-csrf": JSON.parse(pairing.response.body).csrfToken as string,
    "content-type": "application/json",
  };
}

describe("remote command operation identity", () => {
  it("does not start a different prepared render after a slow request body arrives", async () => {
    const { server, state, status } = await start();
    const auth = await pair(server, status.pairingUrl!);
    const startPrepared = vi.fn(async () => ({}) as never);
    state.setHandlers({ startPrepared, resumeCheckpoint: vi.fn(), cancel: vi.fn() });
    state.prepare(request, "a.mp4");
    const pending = post(server, "/api/command/start", auth);
    state.prepare({ ...request, outputToken: "second" }, "b.mp4");
    pending.req.end("{}");
    await pending.complete;
    expect(pending.response.status).toBe(409);
    expect(startPrepared).not.toHaveBeenCalled();
    expect(state.snapshot().state).toBe("PREPARED");
  });

  it("rejects a delayed pause and cancel intent after a different render starts", async () => {
    const { server, state, status } = await start();
    const auth = await pair(server, status.pairingUrl!);
    state.markStarting(request);
    const pause = post(server, "/api/command/pause", auth);
    const intent = post(server, "/api/command/cancel-intent", auth);
    state.markStarting({ ...request, outputToken: "second" });
    pause.req.end("{}");
    intent.req.end("{}");
    await Promise.all([pause.complete, intent.complete]);
    expect(pause.response.status).toBe(409);
    expect(intent.response.status).toBe(409);
    expect(state.snapshot().state).toBe("RUNNING");
  });

  it("serializes QR refreshes and only publishes matching token/image pairs", async () => {
    const { server, status } = await start();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const renderQr = vi.spyOn(QRCode, "toDataURL").mockImplementationOnce((async () => {
      await gate;
      return "data:image/png;base64,first";
    }) as typeof QRCode.toDataURL);
    renderQr.mockResolvedValueOnce("data:image/png;base64,second");
    const first = server.rotatePairing();
    await vi.waitFor(() => expect(renderQr).toHaveBeenCalledTimes(1));
    const second = server.rotatePairing();
    try {
      await Promise.resolve();
      expect(renderQr).toHaveBeenCalledTimes(1);
      expect(server.status().pairingUrl).toBe(status.pairingUrl);
      expect(server.status().qrDataUrl).toBe(status.qrDataUrl);
    } finally {
      release();
      await Promise.allSettled([first, second]);
    }
    expect((await first).pairingUrl).toBe(renderQr.mock.calls[0][0]);
    expect((await second).pairingUrl).toBe(renderQr.mock.calls[1][0]);
    expect(server.status().qrDataUrl).toBe("data:image/png;base64,second");
  });

  it("revokes pending commands immediately on stop even behind an in-flight QR refresh", async () => {
    const { server, state, status } = await start();
    const auth = await pair(server, status.pairingUrl!);
    const startPrepared = vi.fn(async () => ({}) as never);
    state.setHandlers({ startPrepared, resumeCheckpoint: vi.fn(), cancel: vi.fn() });
    state.prepare(request, "a.mp4");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const qr = vi.spyOn(QRCode, "toDataURL").mockImplementationOnce((async () => {
      await gate;
      return "data:image/png;base64,late";
    }) as typeof QRCode.toDataURL);
    const refresh = server.rotatePairing();
    await vi.waitFor(() => expect(qr).toHaveBeenCalled());
    const command = post(server, "/api/command/start", auth);
    const stop = server.stop();
    try {
      command.req.end("{}");
      await command.complete;
      expect(command.response.status).toBe(401);
      expect(startPrepared).not.toHaveBeenCalled();
    } finally {
      release();
      await Promise.allSettled([refresh, stop]);
    }
    expect(server.status()).toMatchObject({ enabled: false, qrDataUrl: undefined });
  });
});
