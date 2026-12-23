import { readFile } from "node:fs/promises";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { AGENT_DIRECTORY, AGENT_ENDPOINT_FILE, type AgentEndpoint } from "./endpoint";

const NOT_RUNNING = "連不到 SceneryWalker。請先開啟 App，並在「遠端控制」裡打開「讓這台電腦的 AI 代理操作」。";

/** Same folder Electron uses for the app's data: the platform's app-data folder plus the product name. */
async function userDataPath(): Promise<string> {
  const override = process.env.SCENERYWALKER_USER_DATA;
  if (override) return override;
  const { productName } = JSON.parse(await readFile(path.join(__dirname, "../../../package.json"), "utf8"));
  const base =
    process.platform === "win32"
      ? (process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"))
      : process.platform === "darwin"
        ? path.join(os.homedir(), "Library", "Application Support")
        : (process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"));
  return path.join(base, productName);
}

/** Runs one command in the running app. The endpoint is read every time, so an app restart needs no reconnect. */
export async function runCommand(name: string, args: Record<string, unknown>): Promise<unknown> {
  let endpoint: AgentEndpoint;
  try {
    endpoint = JSON.parse(
      await readFile(path.join(await userDataPath(), AGENT_DIRECTORY, AGENT_ENDPOINT_FILE), "utf8"),
    );
  } catch {
    throw new Error(NOT_RUNNING);
  }
  // node:http rather than fetch: importing a large folder can take longer than fetch waits for an answer.
  const answer = await new Promise<string>((resolve, reject) => {
    const call = request(
      `${endpoint.url}/commands/${name}`,
      { method: "POST", headers: { Authorization: `Bearer ${endpoint.token}`, "Content-Type": "application/json" } },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        response.on("error", reject);
      },
    );
    call.on("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "ECONNREFUSED" ? new Error(NOT_RUNNING) : error),
    );
    call.end(JSON.stringify(args));
  });
  const { result, error } = JSON.parse(answer) as { result?: unknown; error?: string };
  if (error !== undefined) throw new Error(error);
  return result;
}
