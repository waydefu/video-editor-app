import { createInterface } from "node:readline";
import { commandInputSchema, COMMANDS, isCommandName, type CommandName } from "../../shared/command-catalog";

type RunCommand = (name: string, args: Record<string, unknown>) => Promise<unknown>;

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS =
  "操作使用者電腦上正在執行的 SceneryWalker 影片剪輯 App。先用 project_get 看目前內容；每個修改都會立即出現在使用者的畫面上，並可用 undo 復原。時間一律是毫秒。修改時帶上 project_get 的 version（expectedVersion），避免蓋掉使用者剛做的修改。";

const tools = () =>
  (Object.keys(COMMANDS) as CommandName[]).map((name) => {
    const { title, description, effect } = COMMANDS[name];
    return {
      name,
      title,
      description,
      inputSchema: commandInputSchema(name),
      annotations: { readOnlyHint: effect === "READ", openWorldHint: false },
    };
  });

interface RpcMessage {
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

/** Answers one Model Context Protocol message; undefined when it needs no answer (notifications). */
export async function answerMcp(message: RpcMessage, run: RunCommand): Promise<object | undefined> {
  const { id, method, params = {} } = message;
  if (id === undefined || id === null || method === undefined) return undefined;
  const result = (value: object) => ({ jsonrpc: "2.0", id, result: value });
  const failure = (code: number, text: string) => ({ jsonrpc: "2.0", id, error: { code, message: text } });
  switch (method) {
    case "initialize": {
      const asked = String(params.protocolVersion);
      return result({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "scenerywalker", title: "SceneryWalker 素材整理", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return result({});
    case "tools/list":
      return result({ tools: tools() });
    case "tools/call": {
      const name = String(params.name);
      if (!isCommandName(name)) return failure(-32602, `沒有「${name}」這個工具。`);
      try {
        const value = await run(name, (params.arguments ?? {}) as Record<string, unknown>);
        return result({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        return result({ content: [{ type: "text", text }], isError: true });
      }
    }
    default:
      return failure(-32601, `不支援 ${method}。`);
  }
}

/** Serves MCP over standard input and output, one JSON message per line, until the input closes. */
export async function serveMcp(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  run: RunCommand,
): Promise<void> {
  const pending = new Set<Promise<void>>();
  const send = (message: object) => output.write(`${JSON.stringify(message)}\n`);
  for await (const line of createInterface({ input })) {
    if (!line.trim()) continue;
    let message: RpcMessage;
    try {
      message = JSON.parse(line) as RpcMessage;
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "不是有效的 JSON。" } });
      continue;
    }
    const task: Promise<void> = answerMcp(message, run)
      .then((answer) => void (answer && send(answer)))
      .finally(() => pending.delete(task));
    pending.add(task);
  }
  await Promise.all(pending);
}
