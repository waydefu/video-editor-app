import { useEffect, useRef, useState } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { BackgroundJobSnapshot } from "../../../shared/domain";

/**
 * Adopts a CONCAT_RENDER that is already running in the background (the window was closed with x
 * and reopened) and observes its completion. `monitoring` = this window did not start the render.
 */
export function useBackgroundRenderAdoption({
  mountedRef,
  setRendering,
  setError,
  setBackgroundNotice,
  setHistoryRefreshKey,
  adoptRunningJob,
}: {
  mountedRef: MutableRefObject<boolean>;
  setRendering: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | undefined>>;
  setBackgroundNotice: Dispatch<SetStateAction<string | undefined>>;
  setHistoryRefreshKey: Dispatch<SetStateAction<number>>;
  adoptRunningJob: (job: BackgroundJobSnapshot) => void;
}) {
  const [monitoring, setMonitoring] = useState(false);
  const monitoringJobIdRef = useRef<string | null>(null);

  // Adopt a render that is already running in the background (the user closed
  // this window with × and reopened it). Progress keeps flowing through the
  // regular concat:progress subscription; completion is observed here.
  useEffect(() => {
    const jobsApi = window.sourceApp.getBackgroundJobs;
    if (jobsApi) {
      void jobsApi()
        .then((jobs: BackgroundJobSnapshot[]) => {
          if (!mountedRef.current) return;
          const running = jobs.find((job) => job.kind === "CONCAT_RENDER" && job.status === "RUNNING");
          if (running) {
            monitoringJobIdRef.current = running.id;
            setMonitoring(true);
            setRendering(true);
            adoptRunningJob(running);
          }
        })
        .catch(() => {
          if (mountedRef.current) setBackgroundNotice("無法取得背景轉檔狀態。");
        });
    }
    const onJobs = window.sourceApp.onBackgroundJobs;
    if (!onJobs) return;
    return onJobs((jobs: BackgroundJobSnapshot[]) => {
      const trackedId = monitoringJobIdRef.current;
      if (!trackedId || !mountedRef.current) return;
      const tracked = jobs.find((job) => job.id === trackedId);
      if (!tracked || tracked.status === "RUNNING") return;
      monitoringJobIdRef.current = null;
      setMonitoring(false);
      setRendering(false);
      if (tracked.status === "COMPLETED") {
        setBackgroundNotice("背景轉檔完成，成品已加入下方的輸出檔案庫。");
        setHistoryRefreshKey((value) => value + 1);
      } else if (tracked.status === "FAILED") {
        setError(tracked.error ?? "背景轉檔失敗，請重試。");
      } else {
        setBackgroundNotice("背景轉檔已取消。");
      }
    });
  }, []);

  return { monitoring };
}
