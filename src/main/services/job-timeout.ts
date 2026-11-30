/** Deadline for short single-frame / probe style ffmpeg jobs. */
export const SHORT_JOB_TIMEOUT_MS = 120_000;

/** Deadline scaled by media duration: max(120 s, 3x the media duration). */
export function scaledJobTimeoutMs(durationMs: number | undefined): number {
  const duration = durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  return Math.max(SHORT_JOB_TIMEOUT_MS, Math.round(duration * 3));
}
