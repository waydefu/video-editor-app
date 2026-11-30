import { useCallback, useEffect, useRef, useState } from "react";
import type { BackgroundJobSnapshot, ConcatRenderProgress } from "../../../shared/domain";

/**
 * Latest render progress snapshot plus a 1s tick that advances the displayed elapsed
 * clocks between snapshots while the main process reports a RUNNING timing status.
 */
export function useRenderProgress(rendering: boolean) {
  const [progress, setProgress] = useState<ConcatRenderProgress>();
  const timingSnapshotReceivedAtRef = useRef(performance.now());
  const [timingTick, setTimingTick] = useState(() => performance.now());

  /** Handler for the concat:progress subscription. */
  const receiveProgress = useCallback((next: ConcatRenderProgress) => {
    timingSnapshotReceivedAtRef.current = performance.now();
    setProgress(next);
    setTimingTick(timingSnapshotReceivedAtRef.current);
  }, []);

  /** Seeds progress from a render that is already running in the background. */
  const adoptRunningJob = useCallback((running: BackgroundJobSnapshot) => {
    timingSnapshotReceivedAtRef.current = performance.now();
    setTimingTick(timingSnapshotReceivedAtRef.current);
    setProgress({
      phase: "RENDERING",
      percent: running.percent ?? 0,
      outTimeMs: 0,
      expectedDurationMs: 0,
      attemptElapsedMs: running.attemptElapsedMs,
      cumulativeElapsedMs: running.cumulativeElapsedMs,
      timingCapturedAt: new Date().toISOString(),
      timingStatus: running.attemptElapsedMs === undefined ? undefined : "RUNNING",
    });
  }, []);

  useEffect(() => {
    if (!rendering || progress?.timingStatus !== "RUNNING") return;
    const timer = window.setInterval(() => setTimingTick(performance.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [progress?.timingStatus, rendering]);

  const timingAdvanceMs =
    progress?.timingStatus === "RUNNING" ? Math.max(0, timingTick - timingSnapshotReceivedAtRef.current) : 0;
  const displayedAttemptElapsedMs =
    progress?.attemptElapsedMs === undefined ? undefined : progress.attemptElapsedMs + timingAdvanceMs;
  const displayedCumulativeElapsedMs =
    progress?.cumulativeElapsedMs === undefined ? undefined : progress.cumulativeElapsedMs + timingAdvanceMs;

  return {
    progress,
    setProgress,
    receiveProgress,
    adoptRunningJob,
    displayedAttemptElapsedMs,
    displayedCumulativeElapsedMs,
  };
}
