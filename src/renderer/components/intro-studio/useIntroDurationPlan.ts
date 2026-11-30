import { parseMinuteSecondInput } from "../../format";
import { INTRO_MIN_SEGMENT_MS } from "../../../shared/domain";
import type { useIntroState } from "./useIntroState";
import type { useIntroOperations } from "./useIntroOperations";

type FromIntroState = ReturnType<typeof useIntroState>;
type FromIntroOperations = ReturnType<typeof useIntroOperations>;

/** Target/maximum duration validation and saving, plus the story direction. */
export function useIntroDurationPlan(
  ctx: Pick<
    FromIntroState,
    | "baseAssetId"
    | "busyRef"
    | "introPrompt"
    | "projectRef"
    | "segmentMaxSecondsText"
    | "setError"
    | "setNotice"
    | "targetDurationText"
  > &
    Pick<FromIntroOperations, "applyProject" | "beginOperation">,
) {
  const {
    applyProject,
    baseAssetId,
    beginOperation,
    busyRef,
    introPrompt,
    projectRef,
    segmentMaxSecondsText,
    setError,
    setNotice,
    targetDurationText,
  } = ctx;
  const readTargetDuration = (): number | undefined => {
    const durationMs = parseMinuteSecondInput(targetDurationText);
    if (durationMs === undefined || durationMs < INTRO_MIN_SEGMENT_MS) {
      setError("片頭目標時間至少需要 0:03，例如 1:30 或 4:00。");
      return undefined;
    }
    return durationMs;
  };

  const readSegmentMaxDuration = (): number | undefined => {
    const seconds = Number(segmentMaxSecondsText);
    if (!Number.isFinite(seconds) || seconds < 3 || seconds > 22) {
      setError("每段最高時間請輸入 3 到 22 秒，例如 15。");
      return undefined;
    }
    return Math.round(seconds * 1000);
  };

  const readDurationPlan = () => {
    const targetDurationMs = readTargetDuration();
    if (targetDurationMs === undefined) return undefined;
    const maxSegmentDurationMs = readSegmentMaxDuration();
    if (maxSegmentDurationMs === undefined) return undefined;
    return { targetDurationMs, maxSegmentDurationMs };
  };

  const saveDurationPlan = async (
    plan: { targetDurationMs: number; maxSegmentDurationMs: number },
    isCurrent: () => boolean,
  ): Promise<boolean> => {
    const target = await window.sourceApp.setIntroTargetDuration(plan.targetDurationMs);
    if (!isCurrent()) return false;
    applyProject(target, "TARGET");
    const updated = await window.sourceApp.setIntroSegmentMaxDuration(plan.maxSegmentDurationMs);
    if (!isCurrent()) return false;
    applyProject(updated, "MAXIMUM");
    setNotice(
      updated.introSegments.length
        ? `已將每段限制在 ${plan.maxSegmentDurationMs / 1000} 秒內，並依片頭總長盡量平均分配；較短來源與照片仍受可用長度限制。`
        : `已保存每段最高 ${plan.maxSegmentDurationMs / 1000} 秒；下一次分析會依此平均分配。`,
    );
    return true;
  };

  const applyDurationPlan = async () => {
    if (busyRef.current) return;
    setError(undefined);
    setNotice(undefined);
    const plan = readDurationPlan();
    if (!plan) return;
    const operation = beginOperation();
    if (!operation) return;
    try {
      await saveDurationPlan(plan, operation.isCurrent);
    } catch (reason) {
      if (operation.isCurrent()) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      operation.finish();
    }
  };

  const saveIntroDirection = async () => {
    const operation = beginOperation();
    if (!operation) return;
    setError(undefined);
    setNotice(undefined);
    try {
      const updated = await window.sourceApp.setAiStoryContext({
        ...projectRef.current.aiStoryContext,
        introPrompt: introPrompt.trim(),
        introBaseAssetId: baseAssetId || undefined,
      });
      if (!operation.isCurrent()) return;
      applyProject(updated);
      setNotice("片頭文字指示與基底素材已保存；重新分析時會優先依此判斷人物、事件與故事。");
    } catch (reason) {
      if (operation.isCurrent()) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      operation.finish();
    }
  };

  return {
    readTargetDuration,
    readSegmentMaxDuration,
    readDurationPlan,
    saveDurationPlan,
    applyDurationPlan,
    saveIntroDirection,
  };
}
