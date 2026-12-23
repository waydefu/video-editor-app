import type { CommandCaller, CommandRecord } from "../../shared/domain";
import {
  assertCommandArgs,
  COMMANDS,
  isCommandName,
  type CommandArgs,
  type CommandName,
} from "../../shared/command-catalog";

export type CommandHandlers = { [C in CommandName]: (args: CommandArgs<C>) => unknown };

const RECENT_LIMIT = 20;

/** Single entry point for commands from outside the window: checks who may call what and the arguments, then runs it. */
export class CommandRegistry {
  private readonly recentCommands: CommandRecord[] = [];

  private listener: () => void = () => {};

  constructor(private readonly handlers: CommandHandlers) {}

  setRecordListener(listener: () => void): void {
    this.listener = listener;
  }

  /** The latest changes made through commands, newest first, so the user can see what an agent did. */
  recent(): CommandRecord[] {
    return structuredClone(this.recentCommands);
  }

  async run(caller: CommandCaller, name: string, args: unknown): Promise<unknown> {
    if (!isCommandName(name)) throw new Error(`沒有「${name}」這個指令。`);
    const spec = COMMANDS[name];
    if (caller === "PHONE" && !("phone" in spec)) throw new Error("手機不能使用這個指令。");
    assertCommandArgs(name, args);
    try {
      const result = await (this.handlers[name] as (args: unknown) => unknown)(args);
      if (spec.effect !== "READ") this.record({ caller, title: spec.title });
      return result ?? null;
    } catch (error) {
      if (spec.effect !== "READ")
        this.record({ caller, title: spec.title, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  private record(entry: Omit<CommandRecord, "at">): void {
    this.recentCommands.unshift({ at: new Date().toISOString(), ...entry });
    this.recentCommands.splice(RECENT_LIMIT);
    this.listener();
  }
}
