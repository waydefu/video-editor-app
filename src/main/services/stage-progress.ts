/**
 * Aggregate progress for concurrently running render jobs. Each job reports its own
 * percent; the overall value sums every running job, so whichever worker reported last
 * cannot move the bar, and emitted values never decrease.
 */
export class StageProgressTracker {
  private readonly running = new Map<string, number>();
  private lastEmitted = 0;

  constructor(private readonly maxPercent = 70) {}

  report(jobId: string, jobPercent: number, completedJobs: number, totalJobs: number): number {
    this.running.set(jobId, Math.min(100, Math.max(0, Number.isFinite(jobPercent) ? jobPercent : 0)));
    const runningFraction = [...this.running.values()].reduce((sum, value) => sum + value / 100, 0);
    const aggregate =
      totalJobs > 0 ? Math.min(this.maxPercent, ((completedJobs + runningFraction) / totalJobs) * this.maxPercent) : 0;
    this.lastEmitted = Math.max(this.lastEmitted, aggregate);
    return this.lastEmitted;
  }

  /** Call when a job completes or fails; completed jobs are then counted via completedJobs. */
  finish(jobId: string): void {
    this.running.delete(jobId);
  }
}
