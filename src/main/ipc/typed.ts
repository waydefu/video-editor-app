import type { IpcMainInvokeEvent } from "electron";
import type {
  IpcArgs,
  IpcChannel,
  IpcEventChannel,
  IpcEventContract,
  IpcPlainChannel,
  IpcProjectChannel,
  IpcResult,
} from "../../shared/ipc-contract";
import { validateIpcArgs } from "./arg-guards";

/** A handler whose argument tuple and result are taken from the IPC contract. */
export type IpcHandler<C extends IpcChannel> = (
  event: IpcMainInvokeEvent,
  ...args: IpcArgs<C>
) => IpcResult<C> | Promise<IpcResult<C>>;

/** Registration surface handed to handlers: `handle` for plain channels, `handleProject` for project-scoped ones. */
export interface TypedIpcMain {
  handle<C extends IpcPlainChannel>(channel: C, listener: IpcHandler<C>): void;
  handleProject<C extends IpcProjectChannel>(channel: C, listener: IpcHandler<C>): void;
}

type RawListener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

/**
 * Builds the typed registration surface. `register` is the (already trust-guarded and activity-gated) electron
 * registration; each listener runs the boundary argument check right before the handler body.
 */
export function createTypedIpcMain(register: {
  handle: (channel: string, listener: RawListener) => void;
  handleProject: (channel: string, listener: RawListener) => void;
}): TypedIpcMain {
  const checked =
    (channel: string, listener: RawListener): RawListener =>
    (event, ...args) => {
      validateIpcArgs(channel, args);
      return listener(event, ...args);
    };
  return {
    handle: (channel, listener) => register.handle(channel, checked(channel, listener as unknown as RawListener)),
    handleProject: (channel, listener) =>
      register.handleProject(channel, checked(channel, listener as unknown as RawListener)),
  };
}

/** Sends a typed main -> renderer event; the caller still decides whether the target is alive. */
export function sendIpcEvent<E extends IpcEventChannel>(
  target: { send(channel: string, ...args: unknown[]): void },
  channel: E,
  ...args: IpcEventContract[E]
): void {
  target.send(channel, ...args);
}
