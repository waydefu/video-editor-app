/**
 * Work that several parts of the window may want at the same time (a preview shown by the card, the timeline and
 * the player). The same key runs once; it is stopped only when everyone who asked for it has cancelled.
 */
export class SharedJobs {
  private readonly jobs = new Map<string, { wanted: number; controller: AbortController; result: Promise<unknown> }>();

  get size(): number {
    return this.jobs.size;
  }

  run<T>(key: string, start: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const running = this.jobs.get(key);
    if (running) {
      running.wanted += 1;
      return running.result as Promise<T>;
    }
    const controller = new AbortController();
    const result = start(controller.signal).finally(() => {
      if (this.jobs.get(key)?.controller === controller) this.jobs.delete(key);
    });
    this.jobs.set(key, { wanted: 1, controller, result });
    return result;
  }

  cancel(key: string): void {
    const job = this.jobs.get(key);
    if (!job) return;
    job.wanted -= 1;
    if (job.wanted > 0) return;
    // Forget it first, so asking again starts over instead of joining the cancelled run.
    this.jobs.delete(key);
    job.controller.abort();
  }
}
