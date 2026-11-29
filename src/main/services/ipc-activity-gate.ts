import { AsyncLocalStorage } from "node:async_hooks";

/** Prevent an update from racing in-flight IPC writes or new renderer work. */
export class IpcActivityGate {
  private readonly active = new Set<symbol>();
  private readonly current = new AsyncLocalStorage<symbol>();
  private sealed = false;

  get isSealed(): boolean {
    return this.sealed;
  }

  /** A completion callback may exclude only its own still-active invocation. */
  isBusy(ignoreCurrent = false): boolean {
    const current = this.current.getStore();
    return this.active.size > (ignoreCurrent && current && this.active.has(current) ? 1 : 0);
  }

  async run<T>(operation: () => T | Promise<T>): Promise<T> {
    if (this.sealed) throw new Error("正在安全切換版本，暫時不能開始新作業。");
    const owner = Symbol();
    this.active.add(owner);
    try {
      return await this.current.run(owner, operation);
    } finally {
      this.active.delete(owner);
    }
  }

  seal(): () => void {
    if (this.sealed || this.isBusy()) throw new Error("仍有應用程式操作正在執行，請完成後再更新。");
    this.sealed = true;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.sealed = false;
    };
  }
}
