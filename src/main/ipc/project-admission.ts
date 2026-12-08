import type { ProjectContext, ProjectStore } from "../services/project-store";

/**
 * Admission state shared by every IPC domain: whether a project switch (new/open/save-as) is running and how many
 * project-scoped jobs or subtitle operations are admitted. Import, BGM and metadata jobs commit into the project
 * they started in. Admission is refused while a switch runs, and a switch is refused while any of these jobs is
 * admitted. The context is captured before dialogs; the store re-checks it inside its write queue, so a job that
 * outlives its project drops its result.
 */
export class ProjectAdmission {
  private switchInProgress = false;
  private projectJobs = 0;
  private subtitleOperations = 0;

  constructor(private readonly store: Pick<ProjectStore, "isCurrentProjectContext">) {}

  get switching(): boolean {
    return this.switchInProgress;
  }

  get activeJobs(): number {
    return this.projectJobs;
  }

  get activeSubtitleOperations(): number {
    return this.subtitleOperations;
  }

  readonly runProjectScopedJob = async <T>(context: ProjectContext, operation: () => Promise<T>): Promise<T> => {
    if (this.switchInProgress) throw new Error("專案正在切換，請稍後再試。");
    if (!this.store.isCurrentProjectContext(context)) throw new Error("專案已切換，請重新開始這項作業。");
    this.projectJobs += 1;
    try {
      return await operation();
    } finally {
      this.projectJobs -= 1;
    }
  };

  readonly withProjectOperation = async <T>(operation: () => Promise<T>): Promise<T> => {
    if (this.switchInProgress) throw new Error("專案正在切換，請在載入完成後重試字幕操作。");
    this.subtitleOperations += 1;
    try {
      return await operation();
    } finally {
      this.subtitleOperations -= 1;
    }
  };

  /** Marks a project switch (new/open/save-as) as running for the duration of `operation`. */
  readonly runProjectSwitch = async <T>(operation: () => Promise<T>): Promise<T> => {
    this.switchInProgress = true;
    try {
      return await operation();
    } finally {
      this.switchInProgress = false;
    }
  };
}
