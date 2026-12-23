import { COMMANDS, isCommandName, type CommandName, type ParamSpec } from "../../shared/command-catalog";
import { runCommand } from "./client";
import { serveMcp } from "./mcp";

const placeholder = (spec: ParamSpec): string =>
  spec.enum ? spec.enum.join("|") : spec.type === "array" && spec.items?.type !== "string" ? "JSON" : spec.type;

/** Lists every command, or explains one. */
export function helpText(name?: CommandName): string {
  if (!name)
    return [
      "用法：scenerywalker <指令> [--參數 值]…",
      "　　　scenerywalker help <指令>　看參數說明",
      "　　　scenerywalker mcp　　　　　給 AI 代理使用的 MCP 伺服器",
      "",
      ...(Object.keys(COMMANDS) as CommandName[]).map((key) => `  ${key.padEnd(20)} ${COMMANDS[key].title}`),
    ].join("\n");
  const { title, description } = COMMANDS[name];
  const params = Object.entries<ParamSpec>(COMMANDS[name].params);
  return [
    `${name}　${title}`,
    description,
    ...(params.length ? ["", "參數："] : []),
    ...params.map(
      ([key, spec]) =>
        `  --${key} <${placeholder(spec)}>${spec.optional ? "（可省略）" : ""}${spec.description ? `　${spec.description}` : ""}`,
    ),
  ].join("\n");
}

/** `--clipId abc --inMs 500 --paths a.mp4 --paths b.mp4 --acceptWarnings` → typed arguments. */
export function parseCommandLine(name: CommandName, words: readonly string[]): Record<string, unknown> {
  const params: Readonly<Record<string, ParamSpec>> = COMMANDS[name].params;
  const args: Record<string, unknown> = {};
  for (let index = 0; index < words.length; index += 1) {
    const key = words[index].replace(/^--/, "");
    if (!words[index].startsWith("--") || !Object.hasOwn(params, key))
      throw new Error(`看不懂「${words[index]}」。用 scenerywalker help ${name} 看可用的參數。`);
    const spec = params[key];
    const next = words[index + 1];
    if (spec.type === "boolean" && (next === undefined || next.startsWith("--"))) {
      args[key] = true;
      continue;
    }
    if (next === undefined) throw new Error(`--${key} 後面缺少值。`);
    index += 1;
    if (spec.type === "string") args[key] = next;
    else if (spec.type === "array" && spec.items?.type === "string")
      args[key] = [...((args[key] as string[] | undefined) ?? []), next];
    else
      try {
        args[key] = JSON.parse(next);
      } catch {
        throw new Error(`--${key} 的值不是有效的${spec.type === "number" ? "數字" : " JSON"}。`);
      }
  }
  return args;
}

async function main([name, ...words]: string[]): Promise<void> {
  if (name === "mcp") return serveMcp(process.stdin, process.stdout, runCommand);
  if (name === undefined || name === "help" || name === "--help") {
    console.log(helpText(words[0] !== undefined && isCommandName(words[0]) ? words[0] : undefined));
    return;
  }
  if (!isCommandName(name)) throw new Error(`沒有「${name}」這個指令。用 scenerywalker help 看全部指令。`);
  console.log(JSON.stringify(await runCommand(name, parseCommandLine(name, words)), null, 2));
}

if (require.main === module)
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
