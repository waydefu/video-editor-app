import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import QRCode from "qrcode";
import type { RemoteControlStatus, RemoteRenderSnapshot } from "../../shared/domain";
import { REMOTE_CSS, REMOTE_HTML, REMOTE_JS } from "./remote-control-ui";
import { REMOTE_EDIT_CSS, REMOTE_EDIT_JS } from "./remote-edit-ui";
import { pictureRequest, servePicture, withoutLocalPaths, type PhoneBackend } from "./remote-phone";
import type { RememberedPhones } from "./remote-sessions";
import { redactLocalPaths, type RenderCommandState } from "./render-command-state";

const PAIRING_TTL_MS = 10 * 60_000;
const SESSION_TTL_MS = 8 * 60 * 60_000;
const SESSION_IDLE_MS = 30 * 60_000;
/** For phones that stay signed in, which the user has to turn on. */
const REMEMBERED_TTL_MS = 30 * 24 * 60 * 60_000;
/** Fixed so a bookmark on the phone keeps working; any free port is used when it is taken. */
const REMEMBERED_PORT = 47_830;
const ADDRESS_CHECK_MS = 30_000;
const MAX_BODY_BYTES = 4_096;
/** A clip with many cuts sends them all at once. */
const MAX_COMMAND_BYTES = 256 * 1_024;
const BODY_READ_TIMEOUT_MS = 10_000;
const STOP_DRAIN_MS = 1_000;
const MAX_SESSION_EVENT_STREAMS = 4;

interface PairingSecret {
  tokenHash: string;
  expiresAt: number;
  consumed: boolean;
}

interface SessionRecord {
  key: string;
  expiresAt: number;
  lastSeenAt: number;
  remoteAddress: string;
  csrfHash: string;
  /** Stays signed in when the app is restarted. */
  remembered: boolean;
  cancelNonceHash?: string;
  cancelNonceExpiresAt?: number;
  cancelJobGeneration?: number;
}

interface RateRecord {
  startedAt: number;
  count: number;
}

function token(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeAddress(value?: string): string {
  const raw = value ?? "";
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
}

/** 100.64.0.0/10: the address a computer or phone has on its private, encrypted Tailscale network. */
function isTailscaleAddress(value?: string): boolean {
  const match = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(normalizeAddress(value));
  return Boolean(match && Number(match[1]) >= 64 && Number(match[1]) <= 127);
}

export function isPrivateLanAddress(value?: string): boolean {
  const address = normalizeAddress(value);
  if (address === "127.0.0.1" || address === "::1") return true;
  if (/^10\./.test(address) || /^192\.168\./.test(address)) return true;
  const match = /^172\.(\d{1,3})\./.exec(address);
  if (match && Number(match[1]) >= 16 && Number(match[1]) <= 31) return true;
  if (isTailscaleAddress(address)) return true;
  return /^169\.254\./.test(address) || /^f[cd][0-9a-f]{2}:/i.test(address);
}

function lanAddresses(): string[] {
  const result = new Set<string>();
  for (const records of Object.values(networkInterfaces())) {
    for (const record of records ?? []) {
      if (record.family !== "IPv4" || record.internal || !isPrivateLanAddress(record.address)) continue;
      result.add(record.address);
    }
  }
  const priority = (address: string) => (address.startsWith("192.168.") ? 0 : address.startsWith("10.") ? 1 : 2);
  return [...result].sort((left, right) => priority(left) - priority(right) || left.localeCompare(right));
}

/** One home-network address, then the Tailscale one for use away from home; each gets its own listener and QR code. */
export function remoteListenAddresses(available = lanAddresses()): string[] {
  const home = available.find((address) => !isTailscaleAddress(address));
  const outside = available.find((address) => isTailscaleAddress(address));
  return [home, outside].filter((address) => address !== undefined);
}

function listen(server: Server, port: number, address: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, address, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  response.end(JSON.stringify(body));
}

function text(response: ServerResponse, status: number, contentType: string, body: string): void {
  response.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  });
  response.end(body);
}

// Waits briefly for in-flight requests to finish, then drops what is still open so stop cannot hang on a stalled body.
function closeServer(server: Server): Promise<void> {
  return new Promise<void>((resolve) => {
    const drain = setTimeout(() => {
      server.closeAllConnections();
      resolve();
    }, STOP_DRAIN_MS);
    server.close(() => {
      clearTimeout(drain);
      resolve();
    });
    server.closeIdleConnections();
  });
}

async function readJsonBody(request: IncomingMessage, limit = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  // A stalled body must not keep the request (and therefore a stop) open indefinitely.
  const deadline = setTimeout(() => request.destroy(new Error("請求內容讀取逾時。")), BODY_READ_TIMEOUT_MS);
  try {
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > limit) throw new Error("請求內容過大。");
      chunks.push(buffer);
    }
  } finally {
    clearTimeout(deadline);
  }
  if (!chunks.length) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("請求格式無效。");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("請求格式無效。");
  return parsed as Record<string, unknown>;
}

export class RemoteControlServer {
  private server?: Server;
  private outsideServer?: Server;
  private pairing?: PairingSecret;
  private rawPairingToken?: string;
  private port?: number;
  private addresses: string[] = [];
  private qrDataUrl?: string;
  private outsideQrDataUrl?: string;
  private pairingExpiryTimer?: ReturnType<typeof setTimeout>;
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly clients = new Map<ServerResponse, SessionRecord>();
  private readonly rates = new Map<string, RateRecord>();
  private readonly pairingRates = new Map<string, RateRecord>();
  // Bumped by every stop; a request admitted under an older generation must not dispatch commands.
  private generation = 0;
  private pendingStops = 0;
  private lifecycle: Promise<void> = Promise.resolve();
  private unsubscribe?: () => void;
  private statusListener?: (status: RemoteControlStatus) => void;
  private phone?: PhoneBackend;
  private remember = false;
  private wantedAddresses = "";
  private addressTimer?: ReturnType<typeof setInterval>;
  private retryTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly renderState: RenderCommandState,
    private readonly findAddresses: () => string[] = remoteListenAddresses,
    private readonly rememberedPhones?: RememberedPhones,
  ) {}

  setPhoneBackend(phone: PhoneBackend): void {
    this.phone = phone;
  }

  /** Tells every connected phone that the project changed, whoever changed it. */
  projectChanged(updatedAt: string): void {
    for (const client of this.clients.keys())
      this.writeEvent(client, `event: project\ndata:${JSON.stringify({ updatedAt })}\n\n`);
  }

  /**
   * Phones paired from now on stay signed in for 30 days, also after the app restarts. Turning it off forgets them.
   * A running server starts again, because the address changes with the setting; phones have to scan the new QR code.
   */
  setRemember(remember: boolean): Promise<RemoteControlStatus> {
    return this.serialize(async () => {
      if (remember !== this.remember) {
        const running = Boolean(this.server);
        this.cancelRetry();
        if (running) await this.stopNow();
        this.remember = remember;
        if (!remember) await this.rememberedPhones?.save([]);
        if (running) await this.startNow();
      }
      return this.status();
    });
  }

  private async savePhones(): Promise<void> {
    if (!this.remember) return;
    await this.rememberedPhones?.save(
      [...this.sessions.values()]
        .filter((session) => session.remembered && this.sessionValid(session))
        .map(({ key, csrfHash, remoteAddress, expiresAt }) => ({ key, csrfHash, remoteAddress, expiresAt })),
    );
  }

  /** The computer joined another network, or Tailscale was turned on: listen where phones can reach it now. */
  private refreshAddresses(): void {
    if (JSON.stringify(this.findAddresses()) === this.wantedAddresses) return;
    void this.serialize(async () => {
      if (!this.server) return;
      const port = this.port;
      const sessions = [...this.sessions];
      await this.stopNow();
      for (const [key, session] of sessions) this.sessions.set(key, session);
      await this.startOrRetry(port);
    });
  }

  /** Starts without a person watching: when the network is not ready yet, it tries again until someone turns it off. */
  startInBackground(): Promise<void> {
    return this.serialize(() => this.startOrRetry());
  }

  private async startOrRetry(port?: number): Promise<void> {
    try {
      await this.startNow(port);
    } catch (error) {
      console.error("[remote-control]", error);
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => {
        void this.serialize(async () => {
          // Turned off, or started by hand, in the meantime.
          if (this.retryTimer) await this.startOrRetry(port);
        });
      }, ADDRESS_CHECK_MS);
      this.retryTimer.unref();
    }
  }

  private cancelRetry(): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  setStatusListener(listener: (status: RemoteControlStatus) => void): void {
    this.statusListener = listener;
  }

  start(): Promise<RemoteControlStatus> {
    return this.serialize(() => this.startNow());
  }

  stop(): Promise<RemoteControlStatus> {
    // Revoke immediately, even if the shutdown itself is queued behind QR generation.
    this.generation += 1;
    this.pendingStops += 1;
    return this.serialize(() => this.stopNow()).finally(() => {
      this.pendingStops -= 1;
    });
  }

  // start and stop run one at a time, so a concurrent caller waits and then receives the complete state.
  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.lifecycle.then(task);
    this.lifecycle = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async startNow(preferredPort = this.remember ? REMEMBERED_PORT : 0): Promise<RemoteControlStatus> {
    if (this.server) return this.status();
    if (this.remember)
      for (const phone of (await this.rememberedPhones?.load()) ?? [])
        this.sessions.set(phone.key, { ...phone, lastSeenAt: Date.now(), remembered: true });
    // Only advertise addresses that really have a listener.
    const wanted = this.findAddresses();
    this.wantedAddresses = JSON.stringify(wanted);
    const [address, outsideAddress] = wanted;
    this.addresses = address ? [address] : [];
    const server = createServer((request, response) => void this.handle(request, response));
    this.server = server;
    try {
      const host = address ?? "127.0.0.1";
      await listen(server, preferredPort, host).catch((error: unknown) => {
        if (!preferredPort) throw error;
        return listen(server, 0, host);
      });
      this.port = (server.address() as { port: number }).port;
      if (outsideAddress) {
        const outside = createServer((request, response) => void this.handle(request, response));
        try {
          await listen(outside, this.port, outsideAddress);
          this.outsideServer = outside;
          this.addresses.push(outsideAddress);
        } catch (error) {
          // Tailscale may be signed out; the home network must keep working.
          console.warn("無法在 Tailscale 位址啟動遠端控制。", error);
        }
      }
      this.unsubscribe = this.renderState.subscribe((snapshot) => this.broadcast(snapshot));
      await this.rotatePairingNow();
      this.addressTimer = setInterval(() => this.refreshAddresses(), ADDRESS_CHECK_MS);
      this.addressTimer.unref();
      this.cancelRetry();
      return this.status();
    } catch (error) {
      // A failed bind or QR setup must not leave a phantom "enabled" server.
      if (server.listening) await this.stopNow();
      else {
        this.server = undefined;
        this.port = undefined;
        this.pairing = undefined;
        clearTimeout(this.pairingExpiryTimer);
        this.pairingExpiryTimer = undefined;
        this.rawPairingToken = undefined;
        this.qrDataUrl = undefined;
        this.notifyStatus();
      }
      throw error;
    }
  }

  private async stopNow(): Promise<RemoteControlStatus> {
    this.generation += 1;
    this.cancelRetry();
    clearInterval(this.addressTimer);
    this.addressTimer = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    for (const client of this.clients.keys()) client.end();
    this.clients.clear();
    this.sessions.clear();
    this.rates.clear();
    this.pairingRates.clear();
    this.pairing = undefined;
    clearTimeout(this.pairingExpiryTimer);
    this.pairingExpiryTimer = undefined;
    this.rawPairingToken = undefined;
    this.qrDataUrl = undefined;
    const servers = [this.server, this.outsideServer].filter((server) => server !== undefined);
    this.server = undefined;
    this.outsideServer = undefined;
    this.outsideQrDataUrl = undefined;
    await Promise.all(servers.map(closeServer));
    this.port = undefined;
    this.notifyStatus();
    return this.status();
  }

  rotatePairing(): Promise<RemoteControlStatus> {
    return this.serialize(() => this.rotatePairingNow());
  }

  private async rotatePairingNow(): Promise<RemoteControlStatus> {
    if (!this.server || !this.port) throw new Error("請先啟動遠端控制。");
    const raw = token();
    // Publish the token and its QR image together, only after successful encoding.
    const [qrDataUrl, outsideQrDataUrl] = await Promise.all(
      [this.addresses[0] ?? "127.0.0.1", ...this.addresses.slice(1)].map((address) =>
        QRCode.toDataURL(this.pairingUrl(raw, address), { width: 320, margin: 2, errorCorrectionLevel: "M" }),
      ),
    );
    this.rawPairingToken = raw;
    this.pairing = { tokenHash: hash(raw), expiresAt: Date.now() + PAIRING_TTL_MS, consumed: false };
    this.qrDataUrl = qrDataUrl;
    this.outsideQrDataUrl = outsideQrDataUrl;
    clearTimeout(this.pairingExpiryTimer);
    this.pairingExpiryTimer = setTimeout(() => {
      this.pairingExpiryTimer = undefined;
      this.notifyStatus();
    }, PAIRING_TTL_MS);
    this.pairingExpiryTimer.unref();
    this.notifyStatus();
    return this.status();
  }

  status(): RemoteControlStatus {
    const activePairing = this.server && this.pairing && !this.pairing.consumed && this.pairing.expiresAt > Date.now();
    return {
      enabled: Boolean(this.server),
      port: this.port,
      addresses: [...this.addresses],
      remember: this.remember,
      pairingUrl: activePairing ? this.pairingUrl() : undefined,
      qrDataUrl: activePairing ? this.qrDataUrl : undefined,
      outsideQrDataUrl: activePairing ? this.outsideQrDataUrl : undefined,
      pairingExpiresAt: this.pairing ? new Date(this.pairing.expiresAt).toISOString() : undefined,
      render: this.renderState.snapshot(),
    };
  }

  private pairingUrl(raw = this.rawPairingToken ?? "", address = this.addresses[0] ?? "127.0.0.1"): string {
    return `http://${address}:${this.port}/#pair=${encodeURIComponent(raw)}`;
  }

  private notifyStatus(): void {
    this.statusListener?.(this.status());
  }

  private allowedOrigin(request: IncomingMessage): boolean {
    const origin = request.headers.origin;
    if (!origin) return true;
    if (!this.port) return false;
    return ["127.0.0.1", "localhost", ...this.addresses].some((address) => origin === `http://${address}:${this.port}`);
  }

  private allowedHost(request: IncomingMessage): boolean {
    if (!this.port) return false;
    const host = request.headers.host ?? "";
    return ["127.0.0.1", "localhost", ...this.addresses].some((address) => host === `${address}:${this.port}`);
  }

  private rateAllowed(request: IncomingMessage, signedIn: boolean): boolean {
    // Scrolling through thumbnails and seeking in a video take many requests; strangers still get few.
    const key = `${normalizeAddress(request.socket.remoteAddress)}${signedIn ? ":phone" : ""}`;
    const now = Date.now();
    const current = this.rates.get(key);
    if (!current || now - current.startedAt > 60_000) {
      this.rates.set(key, { startedAt: now, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= (signedIn ? 1_200 : 120);
  }

  private pairingAllowed(request: IncomingMessage): boolean {
    const key = normalizeAddress(request.socket.remoteAddress);
    const now = Date.now();
    const current = this.pairingRates.get(key);
    if (!current || now - current.startedAt > 10 * 60_000) {
      this.pairingRates.set(key, { startedAt: now, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= 10;
  }

  private sessionValid(session: SessionRecord): boolean {
    const now = Date.now();
    return session.expiresAt > now && (session.remembered || now - session.lastSeenAt <= SESSION_IDLE_MS);
  }

  // Run after an awaited body and right before dispatch: the admission checked earlier may have been revoked since.
  private stillAuthorized(request: IncomingMessage, session: SessionRecord, generation: number): boolean {
    return (
      this.pendingStops === 0 &&
      generation === this.generation &&
      this.sessions.get(session.key) === session &&
      this.sessionValid(session) &&
      session.remoteAddress === normalizeAddress(request.socket.remoteAddress) &&
      this.allowedHost(request) &&
      this.allowedOrigin(request)
    );
  }

  /** Pictures are loaded by <img> and <video>, which cannot send the extra header; the cookie is SameSite=Strict. */
  private authenticate(request: IncomingMessage, picture = false): SessionRecord | undefined {
    const match = /(?:^|;\s*)scenery_remote=([A-Za-z0-9_-]{40,})(?:;|$)/.exec(request.headers.cookie ?? "");
    if (!match) return undefined;
    const key = hash(match[1]);
    const session = this.sessions.get(key);
    const now = Date.now();
    if (!session || !this.sessionValid(session)) {
      this.sessions.delete(key);
      return undefined;
    }
    if (session.remoteAddress !== normalizeAddress(request.socket.remoteAddress)) return undefined;
    if (!picture) {
      const csrf = request.headers["x-scenery-csrf"];
      if (typeof csrf !== "string" || hash(csrf) !== session.csrfHash) return undefined;
    } else if ((request.headers["sec-fetch-site"] ?? "same-origin") !== "same-origin") return undefined;
    session.lastSeenAt = now;
    return session;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const generation = this.generation;
    const jobGeneration = this.renderState.currentJobGeneration();
    try {
      if (!this.server || this.pendingStops > 0) {
        json(response, 401, { error: "遠端控制授權已失效，請重新掃描 QR Code。" });
        return;
      }
      if (
        !isPrivateLanAddress(request.socket.remoteAddress) ||
        !this.allowedHost(request) ||
        !this.allowedOrigin(request)
      ) {
        json(response, 403, { error: "只允許同一區域網路或 Tailscale 的安全連線。" });
        return;
      }
      const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
      const picture = request.method === "GET" || request.method === "HEAD" ? pictureRequest(url.pathname) : undefined;
      const authenticatedSession = this.authenticate(request, picture !== undefined);
      if (!this.rateAllowed(request, authenticatedSession !== undefined)) {
        json(response, 429, { error: "請求過於頻繁，請稍後再試。" });
        return;
      }
      if (request.method === "GET" && url.pathname === "/")
        return text(response, 200, "text/html; charset=utf-8", REMOTE_HTML);
      if (request.method === "GET" && url.pathname === "/styles.css")
        return text(response, 200, "text/css; charset=utf-8", REMOTE_CSS + REMOTE_EDIT_CSS);
      if (request.method === "GET" && url.pathname === "/app.js")
        return text(response, 200, "text/javascript; charset=utf-8", REMOTE_JS);
      if (request.method === "GET" && url.pathname === "/edit.js")
        return text(response, 200, "text/javascript; charset=utf-8", REMOTE_EDIT_JS);
      if (request.method === "POST" && url.pathname === "/api/pair") {
        if (!this.pairingAllowed(request)) {
          json(response, 429, { error: "配對失敗次數過多，請在 Windows 端重新產生 QR Code 後稍候再試。" });
          return;
        }
        const body = await readJsonBody(request);
        const raw = typeof body.token === "string" ? body.token : "";
        if (
          this.pendingStops > 0 ||
          generation !== this.generation ||
          !this.pairing ||
          this.pairing.consumed ||
          this.pairing.expiresAt <= Date.now() ||
          hash(raw) !== this.pairing.tokenHash
        ) {
          json(response, 401, { error: "一次性配對連結無效或已使用，請在 Windows 端重新產生。" });
          return;
        }
        this.pairing.consumed = true;
        clearTimeout(this.pairingExpiryTimer);
        this.pairingExpiryTimer = undefined;
        for (const [key, session] of this.sessions) {
          if (!this.sessionValid(session)) this.sessions.delete(key);
        }
        this.rawPairingToken = undefined;
        const sessionToken = token(36);
        const csrfToken = token(24);
        const lifetimeMs = this.remember ? REMEMBERED_TTL_MS : SESSION_TTL_MS;
        this.sessions.set(hash(sessionToken), {
          key: hash(sessionToken),
          expiresAt: Date.now() + lifetimeMs,
          lastSeenAt: Date.now(),
          remembered: this.remember,
          remoteAddress: normalizeAddress(request.socket.remoteAddress),
          csrfHash: hash(csrfToken),
        });
        this.pairingRates.delete(normalizeAddress(request.socket.remoteAddress));
        await this.savePhones().catch((error: unknown) => console.error("[remote-control]", error));
        this.notifyStatus();
        response.setHeader(
          "Set-Cookie",
          `scenery_remote=${sessionToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(lifetimeMs / 1000)}`,
        );
        json(response, 200, {
          csrfToken,
          remembered: this.remember,
          expiresAt: new Date(Date.now() + lifetimeMs).toISOString(),
        });
        return;
      }
      if (!authenticatedSession) {
        json(response, 401, { error: "遠端控制授權已失效，請重新掃描 QR Code。" });
        return;
      }
      if (picture && this.phone) {
        await servePicture(this.phone, picture, request, response);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/run" && this.phone) {
        const body = await readJsonBody(request, MAX_COMMAND_BYTES);
        if (!this.stillAuthorized(request, authenticatedSession, generation)) {
          json(response, 401, { error: "遠端控制授權已失效，請重新掃描 QR Code。" });
          return;
        }
        if (typeof body.command !== "string") throw new Error("沒有這個指令。");
        json(response, 200, { result: withoutLocalPaths(await this.phone.run(body.command, body.args ?? {})) });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/state") {
        json(response, 200, { render: this.wireSnapshot() });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/events") {
        if (
          [...this.clients.values()].filter((session) => session === authenticatedSession).length >=
          MAX_SESSION_EVENT_STREAMS
        ) {
          json(response, 429, { error: "已達遠端事件串流連線上限，請關閉其他分頁。" });
          return;
        }
        response.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        const initial = this.wireSnapshot();
        const keepAlive = setInterval(() => {
          if (!this.sessionValid(authenticatedSession)) response.end();
          else {
            // A phone that only watches the progress sends no requests; its open stream still counts as in use.
            // The sign-in still ends at its fixed time.
            authenticatedSession.lastSeenAt = Date.now();
            this.writeEvent(response, ": keepalive\n\n");
          }
        }, 15_000);
        this.clients.set(response, authenticatedSession);
        response.once("close", () => {
          clearInterval(keepAlive);
          this.clients.delete(response);
        });
        this.writeEvent(response, `id: ${initial.revision}\nevent: snapshot\ndata:${JSON.stringify(initial)}\n\n`);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/command/cancel-intent") {
        const body = await readJsonBody(request);
        if (!this.stillAuthorized(request, authenticatedSession, generation)) {
          json(response, 401, { error: "遠端控制授權已失效，請重新掃描 QR Code。" });
          return;
        }
        if (body.expectedJobGeneration !== jobGeneration || jobGeneration !== this.renderState.currentJobGeneration()) {
          json(response, 409, { error: "轉檔工作已變更，請重新確認目前的工作。" });
          return;
        }
        if (!["RUNNING", "PAUSING", "PAUSED"].includes(this.renderState.snapshot().state)) {
          json(response, 409, { error: "目前沒有可取消的轉檔工作。" });
          return;
        }
        const cancelNonce = token(24);
        authenticatedSession.cancelNonceHash = hash(cancelNonce);
        authenticatedSession.cancelNonceExpiresAt = Date.now() + 30_000;
        authenticatedSession.cancelJobGeneration = this.renderState.currentJobGeneration();
        json(response, 200, {
          cancelNonce,
          expiresAt: new Date(authenticatedSession.cancelNonceExpiresAt).toISOString(),
        });
        return;
      }
      const command =
        request.method === "POST" ? /^\/api\/command\/(start|pause|resume|cancel)$/.exec(url.pathname)?.[1] : undefined;
      if (command) {
        const body = await readJsonBody(request);
        if (!this.stillAuthorized(request, authenticatedSession, generation)) {
          json(response, 401, { error: "遠端控制授權已失效，請重新掃描 QR Code。" });
          return;
        }
        if (body.expectedJobGeneration !== jobGeneration || jobGeneration !== this.renderState.currentJobGeneration()) {
          json(response, 409, { error: "轉檔工作已變更，請重新確認目前的工作。" });
          return;
        }
        if (
          command === "cancel" &&
          (body.confirmation !== "CANCEL" ||
            typeof body.cancelNonce !== "string" ||
            !authenticatedSession.cancelNonceHash ||
            authenticatedSession.cancelNonceExpiresAt! <= Date.now() ||
            hash(body.cancelNonce) !== authenticatedSession.cancelNonceHash ||
            authenticatedSession.cancelJobGeneration !== this.renderState.currentJobGeneration() ||
            !["RUNNING", "PAUSING", "PAUSED"].includes(this.renderState.snapshot().state))
        ) {
          json(response, 409, { error: "取消轉檔需要第二次確認。" });
          return;
        }
        if (command === "cancel") {
          authenticatedSession.cancelNonceHash = undefined;
          authenticatedSession.cancelNonceExpiresAt = undefined;
          authenticatedSession.cancelJobGeneration = undefined;
        }
        if (command === "start") await this.renderState.startPrepared();
        if (command === "pause") this.renderState.requestPause();
        if (command === "resume") await this.renderState.resumeCheckpoint();
        if (command === "cancel") await this.renderState.cancel();
        json(response, 202, { accepted: true, render: this.wireSnapshot() });
        return;
      }
      json(response, 404, { error: "找不到此遠端控制功能。" });
    } catch (error) {
      if (response.headersSent) response.destroy();
      else json(response, 400, { error: redactLocalPaths(error instanceof Error ? error.message : String(error)) });
    }
  }

  // A remote receiver may be stalled for hours during a long render. Drop the
  // connection as soon as its outgoing buffer fills; its reconnect receives a fresh snapshot.
  private writeEvent(client: ServerResponse, data: string): void {
    if (!client.write(data)) {
      this.clients.delete(client);
      client.destroy();
    }
  }

  private wireSnapshot(snapshot: RemoteRenderSnapshot = this.renderState.snapshot()) {
    return { ...snapshot, jobGeneration: this.renderState.currentJobGeneration() };
  }

  private broadcast(snapshot: RemoteRenderSnapshot): void {
    const packet = `id: ${snapshot.revision}\nevent: snapshot\ndata:${JSON.stringify(this.wireSnapshot(snapshot))}\n\n`;
    for (const [client, session] of this.clients) {
      if (!this.sessionValid(session)) client.end();
      else this.writeEvent(client, packet);
    }
    this.notifyStatus();
  }
}
