interface QueuedTask<T> {
  task: () => Promise<T>;
  signal?: AbortSignal;
  onAbort?: () => void;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function cancelledError(): DOMException {
  return new DOMException("工作已取消。", "AbortError");
}

export class TaskPool {
  private active = 0;
  private readonly queue: QueuedTask<unknown>[] = [];

  constructor(private readonly concurrency = 2) {
    if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new Error("concurrency 必須為大於 0 的整數");
  }

  run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) {
        reject(cancelledError());
        return;
      }
      const queued = { task, signal, resolve, reject } as QueuedTask<unknown>;
      if (signal) {
        queued.onAbort = () => {
          const index = this.queue.indexOf(queued);
          if (index < 0) return;
          this.queue.splice(index, 1);
          queued.reject(cancelledError());
        };
        signal.addEventListener("abort", queued.onAbort, { once: true });
      }
      this.queue.push(queued);
      this.drain();
    });
  }

  private drain(): void {
    while (this.active < this.concurrency && this.queue.length > 0) {
      const queued = this.queue.shift()!;
      if (queued.onAbort) queued.signal?.removeEventListener("abort", queued.onAbort);
      if (queued.signal?.aborted) {
        queued.reject(cancelledError());
        continue;
      }

      this.active += 1;
      // Keep immediate start semantics while treating synchronous failures just
      // like promise rejections, so one failed task cannot consume a slot forever.
      let result: Promise<unknown>;
      try {
        result = Promise.resolve(queued.task());
      } catch (error) {
        result = Promise.reject(error);
      }
      void result.then(queued.resolve, queued.reject).finally(() => {
        this.active -= 1;
        this.drain();
      });
    }
  }
}
