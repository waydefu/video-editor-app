/**
 * Main-process job lifecycle: one explicit state machine per job and a registry that owns the AbortController.
 * Pure (no Electron, no I/O). Illegal transitions return false and never throw, so IPC handlers stay safe.
 *
 *   QUEUED -> PREFLIGHT -> RUNNING -> CANCELLING -> CANCELLED
 *                                  \-> COMPLETED / FAILED
 */
export type JobState = "QUEUED" | "PREFLIGHT" | "RUNNING" | "CANCELLING" | "COMPLETED" | "CANCELLED" | "FAILED";
export type TerminalJobState = "COMPLETED" | "CANCELLED" | "FAILED";

const ALLOWED: Readonly<Record<JobState, readonly JobState[]>> = {
  QUEUED: ["PREFLIGHT", "CANCELLING", "CANCELLED", "FAILED"],
  PREFLIGHT: ["RUNNING", "CANCELLING", "CANCELLED", "FAILED"],
  RUNNING: ["CANCELLING", "COMPLETED", "FAILED", "CANCELLED"],
  CANCELLING: ["CANCELLED", "COMPLETED", "FAILED"],
  COMPLETED: [],
  CANCELLED: [],
  FAILED: [],
};

export const isTerminalJobState = (state: JobState): state is TerminalJobState =>
  state === "COMPLETED" || state === "CANCELLED" || state === "FAILED";

export class JobLifecycle {
  private current: JobState = "QUEUED";
  private readonly abortController = new AbortController();

  constructor(
    readonly kind: string,
    /** Monotonically increasing per registry; events carry it so older generations can be recognised. */
    readonly generation: number,
    private readonly isLatest: (job: JobLifecycle) => boolean,
  ) {}

  get state(): JobState {
    return this.current;
  }
  get signal(): AbortSignal {
    return this.abortController.signal;
  }
  get terminal(): boolean {
    return isTerminalJobState(this.current);
  }
  /** True only while this job is the registry's active, non-terminal job (the event is not late or stale). */
  get isCurrent(): boolean {
    return !this.terminal && this.isLatest(this);
  }

  transition(next: JobState): boolean {
    if (!ALLOWED[this.current].includes(next)) return false;
    this.current = next;
    return true;
  }

  /** Idempotent: only the first cancel of a live job aborts; cancelling twice or after a terminal state is a no-op. */
  cancel(reason: string = "USER_CANCEL"): boolean {
    if (!this.transition("CANCELLING")) return false;
    this.abortController.abort(reason);
    return true;
  }
}

export class JobRegistry {
  private generationCounter = 0;
  private active: JobLifecycle | undefined;

  /** Starts a new job. Throws only if another job is still live (callers hold render admission, so this is a bug guard). */
  begin(kind: string): JobLifecycle {
    if (this.active && !this.active.terminal) throw new Error("已有轉檔或資源作業正在進行，請等待完成。");
    const job = new JobLifecycle(kind, ++this.generationCounter, (candidate) => this.active === candidate);
    this.active = job;
    return job;
  }

  get busy(): boolean {
    return this.active !== undefined && !this.active.terminal;
  }
  get activeJob(): JobLifecycle | undefined {
    return this.busy ? this.active : undefined;
  }

  /** Moves the job to its terminal state and frees the registry slot. A no-op if it is already terminal. */
  finish(job: JobLifecycle, outcome: TerminalJobState): boolean {
    // An outcome that is illegal from the current state must still free the slot, so fall back to FAILED.
    const changed = job.transition(outcome) || job.transition("FAILED");
    if (this.active === job && job.terminal) this.active = undefined;
    return changed;
  }

  /** Cancels the active job; when `generation` is given it must match, so a stale request cannot hit a newer job. */
  cancelActive(reason?: string, generation?: number): boolean {
    const job = this.activeJob;
    if (!job || (generation !== undefined && job.generation !== generation)) return false;
    return job.cancel(reason);
  }
}
