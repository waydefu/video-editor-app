import { isTrustedAppNavigation } from "./trusted-navigation";

/** The subset of Electron's `IpcMainEvent` / `IpcMainInvokeEvent` that sender validation needs. */
export interface IpcEventLike {
  sender: { id: number; mainFrame?: unknown };
  senderFrame?: { url: string; processId?: number; routingId?: number } | null;
}

interface FrameLike {
  processId?: number;
  routingId?: number;
}

/**
 * Single choke point deciding whether an IPC message comes from the app's own renderer: a window this app created,
 * its top-level frame (not an iframe), and a document still at the trusted entry URL.
 */
export class IpcTrust {
  private entryUrl: string | undefined;
  private development = false;
  private readonly webContentsIds = new Set<number>();

  configure(entryUrl: string, development: boolean): void {
    this.entryUrl = entryUrl;
    this.development = development;
  }

  registerWebContents(contents: { id: number; once: (event: "destroyed", listener: () => void) => unknown }): void {
    const id = contents.id;
    this.webContentsIds.add(id);
    contents.once("destroyed", () => this.webContentsIds.delete(id));
  }

  reset(): void {
    this.entryUrl = undefined;
    this.webContentsIds.clear();
  }

  isTrusted(event: IpcEventLike): boolean {
    if (!this.entryUrl || !event?.sender || !this.webContentsIds.has(event.sender.id)) return false;
    const frame = event.senderFrame;
    if (!frame || typeof frame.url !== "string") return false;
    const main = event.sender.mainFrame as FrameLike | undefined;
    const sameFrame =
      frame === main ||
      (main !== undefined &&
        frame.processId !== undefined &&
        frame.routingId !== undefined &&
        frame.processId === main.processId &&
        frame.routingId === main.routingId);
    if (!sameFrame) return false;
    return isTrustedAppNavigation(frame.url, this.entryUrl, this.development);
  }

  /** Wraps an `ipcMain.handle` listener: untrusted callers get a rejected promise and the handler never runs. */
  guardHandle<E extends IpcEventLike, A extends unknown[], R>(
    listener: (event: E, ...args: A) => R,
  ): (event: E, ...args: A) => R {
    return (event, ...args) => {
      if (!this.isTrusted(event)) throw new Error("IPC 呼叫來源未受信任，已拒絕。");
      return listener(event, ...args);
    };
  }

  /** Wraps an `ipcMain.on` listener: untrusted messages are dropped. */
  guardOn<E extends IpcEventLike, A extends unknown[]>(
    channel: string,
    listener: (event: E, ...args: A) => unknown,
  ): (event: E, ...args: A) => void {
    return (event, ...args) => {
      if (!this.isTrusted(event)) {
        console.warn(`[ipc] 已丟棄來自未受信任來源的訊息：${channel}`);
        return;
      }
      void listener(event, ...args);
    };
  }
}

export const ipcTrust = new IpcTrust();
