import { useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { ConcatRenderEstimate, ConcatRenderRequest, OutputSelection } from "../../../shared/domain";
import { remoteWarningPrompt, selectedModeEstimate } from "./render-plan";
import type { RenderResourceProfile } from "./render-plan";
import { userErrorMessage } from "../../user-error";
import { useConfirm } from "../../ui/ConfirmProvider";

/**
 * Prepares a render for the iPhone remote start. The preparation is bound to a fingerprint of every
 * setting that affects the render; changing any of them drops the prepared state on the main side too.
 */
export function useRemoteRenderPreparation({
  remotePreparationFingerprint,
  output,
  renderEstimate,
  isMain,
  prependIntro,
  mainStartCardConfirmed,
  resourceProfile,
  currentRenderRequest,
  setShowMainStartCard,
  setError,
}: {
  remotePreparationFingerprint: string;
  output: OutputSelection | undefined;
  renderEstimate: ConcatRenderEstimate | undefined;
  isMain: boolean;
  prependIntro: boolean;
  mainStartCardConfirmed: boolean;
  resourceProfile: RenderResourceProfile;
  currentRenderRequest: (resourceWarningAcknowledged?: boolean) => ConcatRenderRequest;
  setShowMainStartCard: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | undefined>>;
}) {
  const confirm = useConfirm();
  const [remotePreparedAt, setRemotePreparedAt] = useState<string>();
  const [remotePreparedFingerprint, setRemotePreparedFingerprint] = useState<string>();

  useEffect(() => {
    if (!remotePreparedFingerprint || remotePreparedFingerprint === remotePreparationFingerprint) return;
    setRemotePreparedFingerprint(undefined);
    setRemotePreparedAt(undefined);
    void window.sourceApp.clearRemotePreparedRender?.();
  }, [remotePreparationFingerprint, remotePreparedFingerprint]);

  const prepareRemoteRender = async () => {
    if (!output || !window.sourceApp.prepareRemoteRender) return;
    if (!renderEstimate) {
      setError("請先等待 Windows 端完成轉檔資源預估與輸出預檢。");
      return;
    }
    if (isMain && prependIntro && !mainStartCardConfirmed) {
      setError("請先確認正片開始提示頁，再開放手機啟動。");
      setShowMainStartCard(true);
      return;
    }
    const warnings = renderEstimate && selectedModeEstimate(renderEstimate, resourceProfile).warnings;
    if (
      warnings?.length &&
      !(await confirm({
        title: "準備手機遠端啟動",
        message: remoteWarningPrompt(warnings),
        confirmLabel: "準備遠端啟動",
        cancelLabel: "先返回",
      }))
    )
      return;
    try {
      const prepared = await window.sourceApp.prepareRemoteRender(currentRenderRequest(true));
      setRemotePreparedAt(prepared.preparedAt);
      setRemotePreparedFingerprint(remotePreparationFingerprint);
      setError(undefined);
    } catch (reason) {
      setError(userErrorMessage(reason));
    }
  };

  return { remotePreparedAt, prepareRemoteRender };
}
