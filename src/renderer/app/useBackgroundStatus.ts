import { useEffect, useState } from "react";
import type { BackgroundJobSnapshot, PostSuccessPowerStatus } from "../../shared/domain";

/** Main-process driven status: post-success power countdown and background job snapshots. */
export function useBackgroundStatus() {
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundJobSnapshot[]>([]);
  const [powerActionStatus, setPowerActionStatus] = useState<PostSuccessPowerStatus>({ state: "IDLE" });

  useEffect(() => {
    void window.sourceApp
      .getPostSuccessPowerStatus?.()
      .then(setPowerActionStatus)
      .catch(() => undefined);
    const offPowerStatus = window.sourceApp.onPostSuccessPowerStatus?.(setPowerActionStatus);
    return () => offPowerStatus?.();
  }, []);

  useEffect(() => {
    const getJobs = window.sourceApp.getBackgroundJobs;
    const onJobs = window.sourceApp.onBackgroundJobs;
    if (!getJobs || !onJobs) return;
    void getJobs()
      .then(setBackgroundJobs)
      .catch(() => undefined);
    return onJobs(setBackgroundJobs);
  }, []);

  const renderInProgress = backgroundJobs.some((job) => job.kind === "CONCAT_RENDER" && job.status === "RUNNING");

  return { backgroundJobs, powerActionStatus, renderInProgress };
}
