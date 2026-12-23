import { useState } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type {
  ConcatRenderProgress,
  ConcatRenderResult,
  RenderResumeOffer,
  RenderTempLocationConfig,
  RenderTempLocationStatus,
  ResumeCompatibilityReport,
  ResumeStorageAnalysis,
  TemporaryArtifactActionResult,
  TemporaryArtifactInventory,
} from "../../../shared/domain";
import { formatBytes } from "../../format";
import type { RenderTempApi, V083StorageApi } from "./api-types";
import {
  isRegisteredTempPath as isRegisteredTempPathIn,
  projectedFreeAfter as projectedFreeAfterIn,
  selectWizardMoves,
  totalMoveBytes,
} from "./storage-derivations";
import { cancelledWithProgressMessage, renderFailureMessage } from "./render-plan";
import { userErrorMessage } from "../../user-error";
import { useConfirm } from "../../ui/ConfirmProvider";

/**
 * Unfinished-render recovery: the resume offer, its compatibility/storage analysis, the TEMP space
 * wizard, artifact cleanup/move, and the resume itself. Every async step re-checks `mountedRef`
 * before writing state, and failures surface through `setError`.
 */
export function useResumeRecovery({
  mountedRef,
  setError,
  setBackgroundNotice,
  setHistoryRefreshKey,
  setRendering,
  setCancelling,
  setResult,
  setProgress,
  tempLocations,
  setTempLocations,
  tempLocationStatuses,
  setTempLocationStatuses,
}: {
  mountedRef: MutableRefObject<boolean>;
  setError: Dispatch<SetStateAction<string | undefined>>;
  setBackgroundNotice: Dispatch<SetStateAction<string | undefined>>;
  setHistoryRefreshKey: Dispatch<SetStateAction<number>>;
  setRendering: Dispatch<SetStateAction<boolean>>;
  setCancelling: Dispatch<SetStateAction<boolean>>;
  setResult: Dispatch<SetStateAction<ConcatRenderResult | undefined>>;
  setProgress: Dispatch<SetStateAction<ConcatRenderProgress | undefined>>;
  tempLocations: RenderTempLocationConfig[];
  setTempLocations: Dispatch<SetStateAction<RenderTempLocationConfig[]>>;
  tempLocationStatuses: RenderTempLocationStatus[];
  setTempLocationStatuses: Dispatch<SetStateAction<RenderTempLocationStatus[]>>;
}) {
  const confirm = useConfirm();
  const [resumeOffer, setResumeOffer] = useState<RenderResumeOffer>();
  const [resumeCompatibility, setResumeCompatibility] = useState<ResumeCompatibilityReport>();
  const [resumeStorageAnalysis, setResumeStorageAnalysis] = useState<ResumeStorageAnalysis>();
  const [temporaryInventory, setTemporaryInventory] = useState<TemporaryArtifactInventory>();
  const [selectedArtifactIds, setSelectedArtifactIds] = useState<string[]>([]);
  const [storageActionBusy, setStorageActionBusy] = useState(false);
  const [storageWizardOpen, setStorageWizardOpen] = useState(false);
  const [storageWizardArtifactIds, setStorageWizardArtifactIds] = useState<string[]>([]);
  const [storageWizardAutoResume, setStorageWizardAutoResume] = useState(true);
  const [resumeAnalysisBusy, setResumeAnalysisBusy] = useState(false);
  const [remapFromRoot, setRemapFromRoot] = useState("");
  const [remapBusy, setRemapBusy] = useState(false);

  const resumeRender = async (
    confirmBeforeResume = true,
    checkpointIdOverride?: string,
    compatibilityOverride?: ResumeCompatibilityReport,
  ) => {
    if (!resumeOffer || !window.sourceApp.resumeConcatRender) return;
    const targetCheckpointId = checkpointIdOverride ?? resumeOffer.checkpointId;
    const compatibility = compatibilityOverride ?? resumeCompatibility;
    if (
      window.sourceApp.analyzeConcatRenderResume &&
      (compatibility?.checkpointId !== targetCheckpointId ||
        !["FULL_RESUME", "VALIDATED_SEGMENT_REUSE", "REBUILD_AUDIO"].includes(compatibility.decision))
    ) {
      setError("請先按「分析舊轉檔」，確認可重用片段後再續轉。");
      return;
    }
    const missingRecorded = resumeOffer.missingCompletedSegmentCount ?? 0;
    const resumeSummary =
      missingRecorded > 0
        ? `紀錄中有 ${resumeOffer.recordedCompletedSegmentCount ?? resumeOffer.completedSegmentCount} 個完成片段，但其中 ${missingRecorded} 個實體檔案已遺失；續轉時會重新建立缺失片段。`
        : `可沿用 ${resumeOffer.completedSegmentCount}/${resumeOffer.totalSegmentCount} 個目前存在的片段；正式使用前仍會逐檔驗證。`;
    const recoveryNotice = resumeOffer.legacyRecoveryProtected
      ? "舊 checkpoint 與片段會作為唯讀復原來源，先驗證再建立獨立的工作狀態。"
      : resumeOffer.recoverySourcePreserved
        ? "原始復原資料會保留不變。"
        : "";
    if (
      confirmBeforeResume &&
      !(await confirm({
        title: "接續上次轉檔",
        message: `${resumeSummary}\n${recoveryNotice ? `${recoveryNotice}\n` : ""}輸出：${resumeOffer.outputPath}`,
        confirmLabel: "繼續轉檔",
        cancelLabel: "先返回",
      }))
    )
      return;
    setRendering(true);
    setCancelling(false);
    setResult(undefined);
    setError(undefined);
    setProgress({ phase: "PREPARING", percent: 0, outTimeMs: 0, expectedDurationMs: 0 });
    try {
      const completed = await window.sourceApp.resumeConcatRender(targetCheckpointId);
      if (!mountedRef.current) return;
      setResult(completed);
      setResumeOffer(
        completed.cancelled ? await window.sourceApp.getConcatRenderResumeOffer?.().catch(() => undefined) : undefined,
      );
      if (!mountedRef.current) return;
      setHistoryRefreshKey((value) => value + 1);
    } catch (reason) {
      if (!mountedRef.current) return;
      const failure = renderFailureMessage(reason);
      setError(failure.message);
      const offer = await window.sourceApp.getConcatRenderResumeOffer?.();
      if (!mountedRef.current) return;
      setResumeOffer(offer);
      if (failure.cancelled && offer?.completedSegmentCount) setError(cancelledWithProgressMessage(offer));
    } finally {
      if (mountedRef.current) setRendering(false);
    }
  };

  const analyzeResume = async () => {
    if (!resumeOffer || !window.sourceApp.analyzeConcatRenderResume) return;
    setResumeAnalysisBusy(true);
    setError(undefined);
    setResumeStorageAnalysis(undefined);
    setTemporaryInventory(undefined);
    setSelectedArtifactIds([]);
    try {
      const report = await window.sourceApp.analyzeConcatRenderResume(resumeOffer.checkpointId);
      if (mountedRef.current) setResumeCompatibility(report);
      const storageApi = window.sourceApp as V083StorageApi;
      const storage = await storageApi.analyzeConcatRenderStorage?.(resumeOffer.checkpointId);
      const inventory = storage?.inventory ?? (await storageApi.analyzeTemporaryArtifacts?.());
      if (mountedRef.current) {
        if (storage) {
          setResumeStorageAnalysis(storage);
          setTemporaryInventory(storage.inventory);
        } else if (inventory) setTemporaryInventory(inventory);
      }
    } catch (reason) {
      if (mountedRef.current) {
        setResumeCompatibility(undefined);
        setError(userErrorMessage(reason));
      }
    } finally {
      if (mountedRef.current) setResumeAnalysisBusy(false);
    }
  };

  const executeSelectedCleanup = async (action: "DELETE" | "MOVE") => {
    const api = window.sourceApp as V083StorageApi;
    if (!temporaryInventory || selectedArtifactIds.length === 0 || !api.executeTemporaryArtifactActions) return;
    const selected = temporaryInventory.items.filter((item) => selectedArtifactIds.includes(item.artifactId));
    if (selected.some((item) => (action === "DELETE" ? !item.safeToDelete : !item.safeToMove))) return;
    const destinationRoot =
      action === "MOVE" ? (await (window.sourceApp as RenderTempApi).chooseRenderTempLocation())?.path : undefined;
    if (action === "MOVE" && !destinationRoot) return;
    const size = selected.reduce((total, item) => total + item.sizeBytes, 0);
    const paths = selected
      .map(
        (item) => `${item.appVersion ?? "未知版本"} · ${item.path} · ${formatBytes(item.sizeBytes)} · ${item.reason}`,
      )
      .join("\n");
    const message =
      action === "DELETE"
        ? `確認刪除以下 ${selected.length} 個已標記可安全刪除的暫存項目，共 ${formatBytes(size)}？\n\n${paths}`
        : `確認將以下 ${selected.length} 個暫存項目複製並驗證後搬移至 ${destinationRoot}？共 ${formatBytes(size)}。\n\n${paths}`;
    const proceedCleanup = await confirm({
      title: action === "DELETE" ? "刪除暫存項目" : "搬移暫存項目",
      message,
      confirmLabel: action === "DELETE" ? "刪除暫存" : "複製並搬移",
      cancelLabel: "先返回",
      tone: action === "DELETE" ? "danger" : "default",
    });
    if (!proceedCleanup) return;
    setStorageActionBusy(true);
    setError(undefined);
    try {
      const result = await api.executeTemporaryArtifactActions({
        inventoryCapturedAt: temporaryInventory.capturedAt,
        artifactIds: selectedArtifactIds,
        action,
        destinationRoot,
      });
      applyArtifactActionResult(result);
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setStorageActionBusy(false);
    }
  };

  const applyArtifactActionResult = (result: TemporaryArtifactActionResult) => {
    setTemporaryInventory(result.inventory);
    setSelectedArtifactIds([]);
    const analyzeStorage = (window.sourceApp as V083StorageApi).analyzeConcatRenderStorage;
    if (resumeOffer && analyzeStorage) {
      void analyzeStorage(resumeOffer.checkpointId)
        .then(setResumeStorageAnalysis)
        .catch((reason: unknown) => setError(userErrorMessage(reason)));
    }
    setBackgroundNotice(
      result.action === "DELETE"
        ? `已安全清理 ${formatBytes(result.releasedBytes)}；TEMP 清單已重新驗證。`
        : `已完成 ${result.completedArtifactIds.length} 個暫存項目的驗證搬移；TEMP 清單已重新驗證。`,
    );
  };

  const executeSuggestedStoragePlan = async () => {
    const storageApi = window.sourceApp as V083StorageApi;
    const analysis = resumeStorageAnalysis;
    if (!analysis || !resumeOffer || !storageApi.executeConcatRenderStoragePlan) return;
    const artifactIds =
      analysis.plan.action === "PROPOSE_MOVE"
        ? analysis.plan.moveItems.map((item) => item.artifactId)
        : analysis.plan.deleteArtifactIds;
    if (artifactIds.length === 0) return;
    setStorageWizardArtifactIds(artifactIds);
    setStorageWizardAutoResume(true);
    setStorageWizardOpen(true);
  };

  const scanManualMoveAndContinue = async (allowAutoResume = true) => {
    const storageApi = window.sourceApp as V083StorageApi;
    if (!resumeOffer || !storageApi.scanAndRemapConcatRenderArtifacts || !storageApi.analyzeConcatRenderStorage) return;
    setStorageActionBusy(true);
    setError(undefined);
    try {
      const remap = await storageApi.scanAndRemapConcatRenderArtifacts(resumeOffer.checkpointId);
      if (remap.state === "FAILED") {
        const detail = remap.invalidCandidates[0];
        throw new Error(
          detail
            ? `VERIFYING_MOVED_ARTIFACTS：${detail.artifactId} · ${detail.path} · ${detail.reason}`
            : `REMAPPING_CHECKPOINT：仍找不到 ${remap.missingArtifactIds.join("、")}`,
        );
      }
      const analysis = await storageApi.analyzeConcatRenderStorage(remap.checkpointId);
      const refreshedOffer = await window.sourceApp.getConcatRenderResumeOffer?.();
      const refreshedCompatibility = await window.sourceApp.analyzeConcatRenderResume?.(remap.checkpointId);
      setResumeStorageAnalysis(analysis);
      setTemporaryInventory(analysis.inventory);
      if (refreshedOffer) setResumeOffer(refreshedOffer);
      if (refreshedCompatibility) setResumeCompatibility(refreshedCompatibility);
      setBackgroundNotice(`已掃描所有登錄 TEMP、驗證並重新 Mapping ${remap.remappedArtifactIds.length} 個 Artifact。`);
      setStorageWizardOpen(false);
      if (allowAutoResume && storageWizardAutoResume && analysis.canResumeWithoutCleanup)
        await resumeRender(false, remap.checkpointId, refreshedCompatibility);
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setStorageActionBusy(false);
    }
  };

  const submitStorageWizard = async () => {
    const storageApi = window.sourceApp as V083StorageApi;
    const analysis = resumeStorageAnalysis;
    if (
      !analysis ||
      !resumeOffer ||
      storageWizardArtifactIds.length === 0 ||
      !storageApi.executeConcatRenderStoragePlan
    )
      return;
    setStorageActionBusy(true);
    setError(undefined);
    try {
      const result = await storageApi.executeConcatRenderStoragePlan({
        checkpointId: analysis.checkpointId,
        planId: analysis.plan.planId,
        artifactIds: storageWizardArtifactIds,
      });
      setResumeStorageAnalysis(result.analysis);
      setTemporaryInventory(result.analysis.inventory);
      setSelectedArtifactIds([]);
      setBackgroundNotice(
        `空間整理已完成：搬移 ${formatBytes(result.copiedBytes)}，來源清除 ${formatBytes(result.deletedSourceBytes)}；已重新分析續轉空間。`,
      );
      setStorageWizardOpen(false);
      const refreshedOffer = await window.sourceApp.getConcatRenderResumeOffer?.();
      const refreshedCompatibility = await window.sourceApp.analyzeConcatRenderResume?.(result.checkpointId);
      if (refreshedOffer) setResumeOffer(refreshedOffer);
      if (refreshedCompatibility) setResumeCompatibility(refreshedCompatibility);
      if (storageWizardAutoResume && result.analysis.canResumeWithoutCleanup) {
        await resumeRender(false, result.checkpointId, refreshedCompatibility);
      }
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setStorageActionBusy(false);
    }
  };

  const remapMissingResumeSegments = async () => {
    if (!resumeOffer || !window.sourceApp.remapConcatRenderResume) return;
    const fromRoot = remapFromRoot || resumeOffer.missingTempRoots?.[0];
    if (!fromRoot) {
      setError("找不到原始 TEMP 根目錄；請先重新連接原磁碟，再檢查續轉資料。");
      return;
    }
    setRemapBusy(true);
    setError(undefined);
    try {
      const selected = await (window.sourceApp as RenderTempApi).chooseRenderTempLocation();
      if (!selected) return;
      const remapped = await window.sourceApp.remapConcatRenderResume({
        checkpointId: resumeOffer.checkpointId,
        fromRoot,
        toRoot: selected.path,
      });
      setResumeOffer(await window.sourceApp.getConcatRenderResumeOffer?.());
      setRemapFromRoot("");
      setBackgroundNotice(`已驗證並重新對應 ${remapped.remappedSegmentCount} 個完成片段；原始資料未搬移。`);
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setRemapBusy(false);
    }
  };

  const discardResume = async () => {
    if (!resumeOffer || !window.sourceApp.discardConcatRenderResume) return;
    if (resumeOffer.legacyRecoveryProtected) {
      setError("原始續轉資料受保護，不能在此刪除。請先選擇接續上次轉檔，驗證後會建立獨立的工作狀態。");
      return;
    }
    const proceedDiscard = await confirm({
      title: "捨棄上次轉檔進度",
      message: "捨棄後會刪除可重建的轉檔中繼片段與診斷 checkpoint，不會刪除來源或既有成品。",
      confirmLabel: "捨棄進度",
      cancelLabel: "保留",
      tone: "danger",
    });
    if (!proceedDiscard) return;
    try {
      await window.sourceApp.discardConcatRenderResume(resumeOffer.checkpointId);
      setResumeOffer(undefined);
    } catch (reason) {
      setError(userErrorMessage(reason));
    }
  };

  const discardReusableMaster = async () => {
    if (!window.sourceApp.discardConcatVideoMaster) return;
    const proceedMaster = await confirm({
      title: "刪除可重用的畫面 Master",
      message: "來源與既有輸出不會刪除；下次只改音訊時將需要重新編碼畫面。",
      confirmLabel: "刪除 Master",
      cancelLabel: "保留",
      tone: "danger",
    });
    if (!proceedMaster) return;
    try {
      await window.sourceApp.discardConcatVideoMaster();
    } catch (reason) {
      setError(userErrorMessage(reason));
    }
  };

  const storageWizardMoves = selectWizardMoves(resumeStorageAnalysis, storageWizardArtifactIds);
  const storageWizardTotalBytes = totalMoveBytes(storageWizardMoves);
  const storageWizardPrimary = resumeStorageAnalysis?.volumes.find((volume) => volume.role === "PRIMARY");
  const storageWizardFallback = resumeStorageAnalysis?.volumes.find((volume) => volume.role === "FALLBACK");
  const clipboardWriteAvailable =
    typeof (navigator as unknown as { clipboard?: { writeText?: unknown } }).clipboard?.writeText === "function";
  const projectedFreeAfter = (locationId: string) =>
    projectedFreeAfterIn(resumeStorageAnalysis, storageWizardMoves, locationId);
  const isRegisteredTempPath = (targetPath: string) =>
    isRegisteredTempPathIn(targetPath, [...tempLocations, ...tempLocationStatuses]);
  const copyStoragePath = async (targetPath: string) => {
    try {
      await navigator.clipboard.writeText(targetPath);
      setBackgroundNotice(`已複製路徑：${targetPath}`);
    } catch (reason) {
      setError(reason instanceof Error ? userErrorMessage(reason) : "無法存取剪貼簿。請手動選取並複製路徑。");
    }
  };
  const revealStoragePath = async (targetPath: string) => {
    const reveal = (window.sourceApp as V083StorageApi).revealRegisteredRenderTempPath;
    if (!reveal || !isRegisteredTempPath(targetPath)) return;
    try {
      await reveal(targetPath);
    } catch (reason) {
      setError(userErrorMessage(reason));
    }
  };
  const chooseRecoveryDestination = async (): Promise<boolean> => {
    const api = window.sourceApp as RenderTempApi;
    if (!resumeOffer || !api.chooseRenderTempLocation || !api.setRenderTempLocations || !api.analyzeConcatRenderStorage)
      return false;
    setStorageActionBusy(true);
    setError(undefined);
    try {
      const selected = await api.chooseRenderTempLocation();
      if (!selected) return false;
      const primary = tempLocations.find((location) => location.role === "PRIMARY");
      if (primary?.path.toLocaleLowerCase() === selected.path.toLocaleLowerCase()) {
        setError("目的地不能是主要 TEMP；請選擇其他磁碟的資料夾。");
        return false;
      }
      const fallback = tempLocations.find((location) => location.role === "FALLBACK");
      const next = fallback
        ? tempLocations.map((location) =>
            location.id === fallback.id
              ? { ...location, path: selected.path, enabled: true, allowFallback: true }
              : location,
          )
        : [
            ...tempLocations,
            {
              id: `recovery-${Date.now()}`,
              path: selected.path,
              role: "FALLBACK" as const,
              enabled: true,
              allowFallback: true,
            },
          ];
      const saved = await api.setRenderTempLocations(next);
      setTempLocations(saved);
      setTempLocationStatuses(await api.listRenderTempLocations());
      const analysis = await api.analyzeConcatRenderStorage(resumeOffer.checkpointId);
      setResumeStorageAnalysis(analysis);
      setTemporaryInventory(analysis.inventory);
      setStorageWizardArtifactIds(analysis.plan.moveItems.map((item) => item.artifactId));
      setBackgroundNotice(`已登錄次要 TEMP：${selected.path}；空間方案已重新分析。`);
      return true;
    } catch (reason) {
      setError(userErrorMessage(reason));
      return false;
    } finally {
      setStorageActionBusy(false);
    }
  };

  const chooseMovedArtifactFolder = async () => {
    if (await chooseRecoveryDestination()) await scanManualMoveAndContinue(false);
  };

  return {
    resumeOffer,
    setResumeOffer,
    resumeCompatibility,
    resumeStorageAnalysis,
    temporaryInventory,
    selectedArtifactIds,
    setSelectedArtifactIds,
    storageActionBusy,
    storageWizardOpen,
    setStorageWizardOpen,
    storageWizardArtifactIds,
    setStorageWizardArtifactIds,
    storageWizardAutoResume,
    setStorageWizardAutoResume,
    resumeAnalysisBusy,
    remapFromRoot,
    setRemapFromRoot,
    remapBusy,
    resumeRender,
    analyzeResume,
    executeSelectedCleanup,
    executeSuggestedStoragePlan,
    scanManualMoveAndContinue,
    submitStorageWizard,
    remapMissingResumeSegments,
    discardResume,
    discardReusableMaster,
    storageWizardMoves,
    storageWizardTotalBytes,
    storageWizardPrimary,
    storageWizardFallback,
    clipboardWriteAvailable,
    projectedFreeAfter,
    isRegisteredTempPath,
    copyStoragePath,
    revealStoragePath,
    chooseRecoveryDestination,
    chooseMovedArtifactFolder,
  };
}
