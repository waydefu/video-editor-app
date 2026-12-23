import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { AgentControlStatus } from "../../shared/domain";
import { AGENT_DIRECTORY, AGENT_ENDPOINT_FILE, type AgentEndpoint } from "../agent/endpoint";
import type { CommandRegistry } from "../commands/command-registry";
import { writeFileAtomically } from "./atomic-output";

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const HOST = "127.0.0.1";

export interface AgentControlOptions {
  userDataPath: string;
  /** Program and script that run the command-line client; a launcher in App Data always points at the current version. */
  execPath: string;
  cliPath: string;
  platform?: NodeJS.Platform;
}

/** `%` starts a variable in a batch file. */
const batchText = (value: string) => value.replaceAll("%", "%%");
const shellText = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * Lets programs on this computer run app commands. It listens on the loopback address only, and every request needs a
 * token that is new for each start and stored in the signed-in user's App Data folder. Requests from web pages are
 * refused: a page can reach a loopback port, but its requests carry an Origin header.
 */
export class AgentControl {
  private server?: Server;
  private token = "";
  private lifecycle: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly commands: Pick<CommandRegistry, "run" | "recent">,
    private readonly options: AgentControlOptions,
  ) {}

  private get directory(): string {
    return path.join(this.options.userDataPath, AGENT_DIRECTORY);
  }

  private get windows(): boolean {
    return (this.options.platform ?? process.platform) === "win32";
  }

  private get launcherPath(): string {
    return path.join(this.directory, this.windows ? "scenerywalker.cmd" : "scenerywalker");
  }

  status(): AgentControlStatus {
    const mcpServer = this.windows
      ? { command: "cmd", args: ["/c", this.launcherPath, "mcp"] }
      : { command: this.launcherPath, args: ["mcp"] };
    return {
      enabled: Boolean(this.server),
      launcherPath: this.launcherPath,
      mcpConfig: JSON.stringify({ mcpServers: { scenerywalker: mcpServer } }, null, 2),
      recent: this.commands.recent(),
    };
  }

  start(): Promise<void> {
    return this.serialize(async () => {
      if (this.server) return;
      await mkdir(this.directory, { recursive: true });
      // Windows relies on the App Data folder's own permissions.
      if (!this.windows) await chmod(this.directory, 0o700);
      await this.writeLauncher();
      const server = createServer((request, response) => void this.handle(request, response));
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, HOST, () => {
          server.off("error", reject);
          resolve();
        });
      });
      const token = randomBytes(32).toString("base64url");
      const { port } = server.address() as AddressInfo;
      const endpoint: AgentEndpoint = { url: `http://${HOST}:${port}`, token };
      try {
        await writeFileAtomically(path.join(this.directory, AGENT_ENDPOINT_FILE), JSON.stringify(endpoint));
      } catch (error) {
        server.close();
        throw error;
      }
      this.token = token;
      this.server = server;
    });
  }

  stop(): Promise<void> {
    // Refuse new requests at once, even while an earlier start or stop is still finishing.
    this.token = "";
    return this.serialize(async () => {
      const server = this.server;
      if (!server) return;
      this.server = undefined;
      this.token = "";
      await rm(path.join(this.directory, AGENT_ENDPOINT_FILE), { force: true });
      server.close();
      server.closeIdleConnections();
    });
  }

  private serialize(task: () => Promise<void>): Promise<void> {
    const run = this.lifecycle.then(task);
    this.lifecycle = run.catch(() => undefined);
    return run;
  }

  /** The portable app's file name contains its version, so agents are configured with this fixed path instead. */
  private async writeLauncher(): Promise<void> {
    const { execPath, cliPath } = this.options;
    const script = this.windows
      ? [
          "@echo off",
          "chcp 65001 >nul",
          "setlocal",
          'set "ELECTRON_RUN_AS_NODE=1"',
          `"${batchText(execPath)}" "${batchText(cliPath)}" %*`,
          "",
        ].join("\r\n")
      : `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${shellText(execPath)} ${shellText(cliPath)} "$@"\n`;
    await writeFileAtomically(this.launcherPath, script);
    if (!this.windows) await chmod(this.launcherPath, 0o700);
  }

  private authorised(request: IncomingMessage): boolean {
    const { port } = (this.server?.address() as AddressInfo | null) ?? {};
    if (!this.token || request.headers.host !== `${HOST}:${port}` || request.headers.origin !== undefined) return false;
    const given = Buffer.from(request.headers.authorization ?? "");
    const wanted = Buffer.from(`Bearer ${this.token}`);
    return given.length === wanted.length && timingSafeEqual(given, wanted);
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const reply = (status: number, body: unknown) => {
      if (response.destroyed) return;
      response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        // A refused request may still be sending its body.
        ...(status === 200 ? {} : { Connection: "close" }),
      });
      response.end(JSON.stringify(body));
    };
    try {
      if (!this.authorised(request)) return reply(403, { error: "沒有權限，請重新讀取連線資訊。" });
      const name = /^\/commands\/([a-z_]+)$/.exec(request.url ?? "")?.[1];
      if (request.method !== "POST" || !name) return reply(404, { error: "找不到這個功能。" });
      const body = await readBody(request);
      if (body === undefined) return reply(413, { error: "內容太大。" });
      let args: unknown;
      try {
        args = body ? JSON.parse(body) : {};
      } catch {
        return reply(400, { error: "內容不是有效的 JSON。" });
      }
      reply(200, { result: await this.commands.run("AGENT", name, args) });
    } catch (error) {
      reply(422, { error: error instanceof Error ? error.message : String(error) });
    }
  }
}

async function readBody(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}
