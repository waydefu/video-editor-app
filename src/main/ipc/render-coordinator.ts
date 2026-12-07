import { RenderAdmission } from "../services/render-admission";
import type { IpcActivityGate } from "../services/ipc-activity-gate";
import type { PostSuccessPowerScheduler } from "../services/post-success-power";
import type { ProjectAdmission } from "./project-admission";

/**
 * Render admission shared by every domain that starts or blocks on a render (render, YouTube upload, project switch,
 * the update/close gate): the single-flight render admission, the power-scheduling flag and the guarded entry point.
 */
export class RenderCoordinator {
  readonly renderAdmission = new RenderAdmission();
  private schedulingPowerNow = false;

  constructor(
    private readonly activity: Pick<IpcActivityGate, "isSealed">,
    private readonly projectAdmission: Pick<ProjectAdmission, "switching">,
    private readonly postSuccessPower: PostSuccessPowerScheduler,
  ) {}

  /** True while a render itself is handing its success to the power scheduler. */
  get schedulingPower(): boolean {
    return this.schedulingPowerNow;
  }

  readonly notifyPowerSuccess = (...args: Parameters<PostSuccessPowerScheduler["notifySuccess"]>): void => {
    this.schedulingPowerNow = true;
    try {
      this.postSuccessPower.notifySuccess(...args);
    } finally {
      this.schedulingPowerNow = false;
    }
  };

  readonly withRenderAdmission = <T>(operation: () => Promise<T>, startsRender = false): Promise<T> =>
    this.renderAdmission.run(async () => {
      if (this.activity.isSealed) throw new Error("正在安全切換版本，暫時不能開始轉檔。");
      if (this.projectAdmission.switching) throw new Error("專案正在切換，請完成後再轉檔。");
      // A new render cancels any countdown before its preflight; the power check ignores render admission.
      if (startsRender && this.postSuccessPower.isScheduled)
        this.postSuccessPower.cancel("偵測到新的轉檔工作；已取消先前排定的電源動作。");
      return operation();
    });
}
