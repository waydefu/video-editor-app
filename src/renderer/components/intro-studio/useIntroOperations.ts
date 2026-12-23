import type { IntroSuggestion, ProjectManifest } from "../../../shared/domain";
import { formatMinuteSecondInput } from "../../format";
import { DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS, DEFAULT_INTRO_TARGET_DURATION_MS } from "../../../shared/domain";
import type { useIntroState } from "./useIntroState";
import type { IntroStudioProps } from "./types";
import { userErrorMessage } from "../../user-error";

type FromIntroState = ReturnType<typeof useIntroState>;

/** Single-flight project operations that ignore results after the workspace is gone. */
export function useIntroOperations(
  ctx: Pick<IntroStudioProps, "onProjectUpdated"> &
    Pick<
      FromIntroState,
      | "busyRef"
      | "captureOperation"
      | "projectRef"
      | "setAssets"
      | "setBusy"
      | "setError"
      | "setManualAddResult"
      | "setManualAssetId"
      | "setNotice"
      | "setSegmentMaxSecondsText"
      | "setSelectedId"
      | "setSuggestions"
      | "setTargetDurationText"
    >,
) {
  const {
    busyRef,
    captureOperation,
    onProjectUpdated,
    projectRef,
    setAssets,
    setBusy,
    setError,
    setManualAddResult,
    setManualAssetId,
    setNotice,
    setSegmentMaxSecondsText,
    setSelectedId,
    setSuggestions,
    setTargetDurationText,
  } = ctx;
  // A write may refresh the entire manifest. Only replace pristine inputs or the
  // particular setting this operation has actually saved.
  const applyProject = (updated: ProjectManifest, savedDuration?: "TARGET" | "MAXIMUM") => {
    const previous = projectRef.current;
    projectRef.current = updated;
    onProjectUpdated(updated);
    setAssets(updated.sources);
    setSuggestions(updated.introSegments);
    setTargetDurationText((current) =>
      savedDuration === "TARGET" ||
      current === formatMinuteSecondInput(previous.introTargetDurationMs ?? DEFAULT_INTRO_TARGET_DURATION_MS)
        ? formatMinuteSecondInput(updated.introTargetDurationMs ?? DEFAULT_INTRO_TARGET_DURATION_MS)
        : current,
    );
    setSegmentMaxSecondsText((current) =>
      savedDuration === "MAXIMUM" ||
      current === String((previous.introSegmentMaxDurationMs ?? DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS) / 1000)
        ? String((updated.introSegmentMaxDurationMs ?? DEFAULT_INTRO_SEGMENT_MAX_DURATION_MS) / 1000)
        : current,
    );
    setManualAssetId((current) =>
      updated.sources.some((asset) => asset.id === current) ? current : (updated.sources[0]?.id ?? ""),
    );
    setSelectedId((current) =>
      updated.introSegments.some((item) => item.id === current) ? current : updated.introSegments[0]?.id,
    );
  };

  const beginOperation = () => {
    if (busyRef.current) return undefined;
    const isCurrent = captureOperation();
    busyRef.current = true;
    setBusy(true);
    setManualAddResult(undefined);
    return {
      isCurrent,
      finish: () => {
        if (!isCurrent()) return;
        busyRef.current = false;
        setBusy(false);
      },
    };
  };

  const persistSuggestions = async (next: IntroSuggestion[], isCurrent: () => boolean, focusId?: string) => {
    const updated = await window.sourceApp.setIntroSegments(next);
    if (!isCurrent()) return;
    applyProject(updated);
    if (focusId) setSelectedId(focusId);
  };

  const mutateProject = async (write: () => Promise<ProjectManifest>, notice?: string) => {
    const operation = beginOperation();
    if (!operation) return;
    setError(undefined);
    try {
      const updated = await write();
      if (!operation.isCurrent()) return;
      applyProject(updated);
      if (notice) setNotice(notice);
    } catch (reason) {
      if (operation.isCurrent()) setError(userErrorMessage(reason));
    } finally {
      operation.finish();
    }
  };

  /** Like mutateProject, but the caller shows the error next to its own control. */
  const writeFromControl = async (write: () => Promise<ProjectManifest>) => {
    const operation = beginOperation();
    if (!operation) return;
    try {
      const updated = await write();
      if (operation.isCurrent()) applyProject(updated);
    } finally {
      operation.finish();
    }
  };

  const removeSuggestion = (id: string) => mutateProject(() => window.sourceApp.removeIntroSegment(id));

  const restoreSuggestion = (id: string) => mutateProject(() => window.sourceApp.restoreIntroSegment(id));

  return {
    applyProject,
    beginOperation,
    persistSuggestions,
    mutateProject,
    writeFromControl,
    removeSuggestion,
    restoreSuggestion,
  };
}
