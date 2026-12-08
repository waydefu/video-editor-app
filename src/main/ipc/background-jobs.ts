import { randomUUID } from "node:crypto";
import { BrowserWindow } from "electron";
import type {
  BackgroundJobKind,
  BackgroundJobSnapshot,
  BackgroundJobStatus,
  ProjectManifest,
} from "../../shared/domain";
import { sendIpcEvent } from "./typed";

/**
 * Registry of renderer-visible background jobs (import, BGM, AI, render analysis). Shared by every IPC domain so the
 * "jobs" panel, project-switch refusal and the update/close gate all see the same list.
 */
export class BackgroundJobRegistry {
  private readonly jobs = new Map<string, BackgroundJobSnapshot>();

  constructor(private readonly currentProject: () => Pick<ProjectManifest, "id" | "name" | "timelineRevision">) {}

  private sorted(): BackgroundJobSnapshot[] {
    return [...this.jobs.values()].sort((left, right) => right.startedAt.localeCompare(left.startedAt));
  }

  private publish(): void {
    const jobs = this.sorted();
    for (const window of BrowserWindow.getAllWindows())
      if (!window.isDestroyed()) sendIpcEvent(window.webContents, "background:jobs", jobs);
  }

  private prune(): void {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [id, job] of this.jobs)
      if (job.status !== "RUNNING" && Date.parse(job.finishedAt ?? job.startedAt) < cutoff) this.jobs.delete(id);
  }

  /** Snapshot for `background:get-jobs` (prunes finished jobs older than 30 minutes first). */
  snapshot(): BackgroundJobSnapshot[] {
    this.prune();
    return this.sorted();
  }

  running(): BackgroundJobSnapshot[] {
    return [...this.jobs.values()].filter((job) => job.status === "RUNNING");
  }

  readonly begin = (kind: BackgroundJobKind, label: string): string => {
    this.prune();
    const id = randomUUID();
    const project = this.currentProject();
    this.jobs.set(id, {
      id,
      kind,
      label,
      status: "RUNNING",
      startedAt: new Date().toISOString(),
      projectId: project.id,
      projectName: project.name,
      projectRevision: project.timelineRevision,
    });
    this.publish();
    return id;
  };

  readonly update = (
    id: string,
    patch: Pick<BackgroundJobSnapshot, "percent" | "detail" | "attemptElapsedMs" | "cumulativeElapsedMs">,
  ): void => {
    const current = this.jobs.get(id);
    if (!current) return;
    this.jobs.set(id, { ...current, ...patch });
    this.publish();
  };

  readonly finish = (
    id: string,
    status: BackgroundJobStatus,
    patch: Pick<BackgroundJobSnapshot, "detail" | "error"> = {},
  ): void => {
    const current = this.jobs.get(id);
    if (!current) return;
    this.jobs.set(id, {
      ...current,
      ...patch,
      status,
      percent: status === "COMPLETED" ? 100 : current.percent,
      finishedAt: new Date().toISOString(),
    });
    this.publish();
  };
}
