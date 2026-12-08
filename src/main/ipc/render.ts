import { validateShortsBgm } from "../../shared/shorts-bgm";
import { randomUUID } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, clipboard, dialog, shell as electronShell } from "electron";
import type {
  AudioPreviewRequest,
  ConcatRenderEstimateRequest,
  ConcatRenderRequest,
  RenderTempLocationConfig,
  RenderTempLocationStatus,
  RenderCheckpointRemapRequest,
  ExecuteResumeStoragePlanRequest,
  ExecuteTemporaryArtifactActionsRequest,
} from "../../shared/domain";
import { ConcatRenderService } from "../services/concat-render";
import { ProjectStore, type ProjectContext } from "../services/project-store";
import { ExternalPlayerService } from "../services/external-player";
import { OutputHistoryStore, registerCompletedRender } from "../services/output-history";
import { UserPreferencesStore } from "../services/user-preferences";
import { nextAvailableOutputPath, safePreviewFileName } from "../services/output-path";
import { buildRenderEstimate, buildRenderEstimateWorkload } from "../services/render-estimate";
import { RenderPowerGuard } from "../services/render-power-guard";
import { buildRuntimeRenderPolicy, captureSystemResources, resourceWarnings } from "../services/system-resource";
import { RenderHardwareService } from "../services/render-hardware";
import { RenderBenchmarkService } from "../services/render-benchmark";
import { resourceProfileFromLegacy } from "../../shared/render-resource";
import { AudioPreviewService } from "../services/audio-preview";
import { RenderCommandState } from "../services/render-command-state";
import { validateRenderTemporaryFolder } from "../services/render-disk-space";
import { evaluateRenderTempPreflight, probeRenderTempLocations } from "../services/render-temp-scheduler";
import { describeRenderTempLocation } from "../services/render-temp-scheduler";
import { scanRegisteredTemporaryArtifacts } from "../services/temporary-artifact-inventory";
import { completedRenderQualifies, PostSuccessPowerScheduler } from "../services/post-success-power";
import { JobRegistry, type JobLifecycle, type TerminalJobState } from "../services/job-lifecycle";
import { sendIpcEvent } from "./typed";

import type { TypedIpcMain } from "./typed";
import type { ProjectAdmission } from "./project-admission";
import type { RenderCoordinator } from "./render-coordinator";
import type { BackgroundJobRegistry } from "./background-jobs";

const RENDER_RESOLUTIONS = new Set(["360P", "480P", "720P", "1080P", "1440P", "4K"]);
const RENDER_CODECS = new Set(["H264_NVENC", "H265_NVENC", "H265_QSV", "H264_QSV", "H265", "H264"]);

/** Output locations the renderer was authorised to write to (token -> path), cleared when the project changes. */
export type OutputTokenMap = Map<
  string,
  { outputPath: string; createdAt: number; allowOverwrite: boolean; context: ProjectContext }
>;

export interface RenderIpcDeps {
  ipcMain: TypedIpcMain;
  store: ProjectStore;
  admission: ProjectAdmission;
  renderCoordinator: RenderCoordinator;
  backgroundJobs: BackgroundJobRegistry;
  userPreferences: UserPreferencesStore;
  concatRenderer: ConcatRenderService;
  renderCommands: RenderCommandState;
  outputTokens: OutputTokenMap;
  outputHistory: OutputHistoryStore;
  externalPlayers: ExternalPlayerService;
  renderPowerGuard: RenderPowerGuard;
  renderHardware: RenderHardwareService;
  renderBenchmark: RenderBenchmarkService;
  audioPreviews: AudioPreviewService;
  postSuccessPower: PostSuccessPowerScheduler;
}

export interface RenderIpcStatus {
  hasActiveAudioPreview: () => boolean;
}

/** Render, audio preview, Render TEMP, resume/recovery and output-history handlers. */
export function registerRenderIpc(deps: RenderIpcDeps): RenderIpcStatus {
  const {
    ipcMain,
    store,
    admission,
    renderCoordinator,
    backgroundJobs,
    userPreferences,
    concatRenderer,
    renderCommands,
    outputTokens,
    outputHistory,
    externalPlayers,
    renderPowerGuard,
    renderHardware,
    renderBenchmark,
    audioPreviews,
    postSuccessPower,
  } = deps;
  const { renderAdmission, withRenderAdmission, notifyPowerSuccess } = renderCoordinator;
  const { begin: beginBackgroundJob, update: updateBackgroundJob, finish: finishBackgroundJob } = backgroundJobs;
  const concatJobs = new JobRegistry();
  let audioPreviewController: AbortController | undefined;
  const appWorkingSetBytes = () =>
    app.getAppMetrics().reduce((sum, metric) => sum + Math.max(0, metric.memory?.workingSetSize ?? 0) * 1024, 0);

  const estimateConcatWithSystem = async (outputPath: string, request: ConcatRenderEstimateRequest) => {
    const defaults = userPreferences.snapshot().renderDefaults;
    const configuredTemp = defaults.renderTemporaryFolder ?? app.getPath("temp");
    const configuredLocations = defaults.tempLocations?.length
      ? defaults.tempLocations
      : [{ id: "primary", path: configuredTemp, role: "PRIMARY" as const, enabled: true, allowFallback: true }];
    const tempLocationStatuses = await probeRenderTempLocations(configuredLocations);
    const resourceTemp =
      tempLocationStatuses.find((item) => item.role === "PRIMARY" && item.available) ??
      tempLocationStatuses.find((item) => item.available);
    const renderTemp = resourceTemp ?? (await validateRenderTemporaryFolder(configuredTemp));
    const workload = buildRenderEstimateWorkload(
      store.getProject().sources,
      request.orderedAssetIds,
      request.clipSelections,
      request.expectedDurationMs,
      request.transitionSeconds,
      request.generatedInputCount,
    );
    const systemResources = await captureSystemResources(outputPath, {
      appWorkingSetBytes: appWorkingSetBytes(),
      tempPath: renderTemp.path,
    });
    const resourceProfile = resourceProfileFromLegacy(request);
    const maximumRenderRamGiB = request.maximumRenderRamGiB ?? defaults.maximumRenderRamGiB;
    const maximumRenderTempGiB = request.maximumRenderTempGiB ?? defaults.maximumRenderTempGiB;
    const baselineEstimate = buildRenderEstimate(
      outputPath,
      systemResources.outputDriveFreeBytes,
      request.expectedDurationMs,
      request.resolution,
      request.videoCodec,
      request.lowMemorySegmented === true,
      workload,
      systemResources.availableRamBytes,
      systemResources.totalRamBytes,
      undefined,
      undefined,
      systemResources.outputDriveCapacityBytes,
      renderTemp.path,
      renderTemp.freeBytes,
      resourceProfile,
    );
    const lowPolicy = buildRuntimeRenderPolicy(
      true,
      baselineEstimate.modeEstimates.lowMemory,
      systemResources.totalRamBytes,
      systemResources.availableRamBytes,
      baselineEstimate.workload.visualInputCount,
      systemResources,
      false,
      maximumRenderRamGiB,
      maximumRenderTempGiB,
    );
    const normalPolicy = buildRuntimeRenderPolicy(
      false,
      baselineEstimate.modeEstimates.normal,
      systemResources.totalRamBytes,
      systemResources.availableRamBytes,
      baselineEstimate.workload.visualInputCount,
      systemResources,
      false,
      maximumRenderRamGiB,
      maximumRenderTempGiB,
    );
    const highSpeedPolicy = buildRuntimeRenderPolicy(
      false,
      baselineEstimate.modeEstimates.highSpeed ?? baselineEstimate.modeEstimates.normal,
      systemResources.totalRamBytes,
      systemResources.availableRamBytes,
      baselineEstimate.workload.visualInputCount,
      systemResources,
      true,
      maximumRenderRamGiB,
      maximumRenderTempGiB,
    );
    const estimate = buildRenderEstimate(
      outputPath,
      systemResources.outputDriveFreeBytes,
      request.expectedDurationMs,
      request.resolution,
      request.videoCodec,
      request.lowMemorySegmented === true,
      workload,
      systemResources.availableRamBytes,
      systemResources.totalRamBytes,
      {
        lowMemory: lowPolicy.maxVisualInputsPerStage,
        normal: normalPolicy.maxVisualInputsPerStage,
        highSpeed: highSpeedPolicy.maxVisualInputsPerStage,
      },
      {
        lowMemory: lowPolicy.maximumParallelJobs,
        normal: normalPolicy.maximumParallelJobs,
        highSpeed: highSpeedPolicy.maximumParallelJobs,
      },
      systemResources.outputDriveCapacityBytes,
      renderTemp.path,
      renderTemp.freeBytes,
      resourceProfile,
    );
    const enrichMode = (base: typeof estimate.modeEstimates.lowMemory, policy: typeof lowPolicy) => {
      const warnings = resourceWarnings(systemResources, base, policy);
      if (
        policy.maximumRenderTempBytes &&
        (base.diskBreakdown?.peakWorkingBytes ?? base.estimatedTemporaryBytes) > policy.maximumRenderTempBytes
      ) {
        warnings.push(
          `此模式預估 APP 工作檔峰值高於 TEMP 上限 ${(policy.maximumRenderTempBytes / 1024 ** 3).toFixed(0)} GB；排程器不會超限，將縮減工作或在安全邊界暫停。`,
        );
      }
      const commitDanger = Boolean(
        systemResources.commitLimitBytes &&
        systemResources.committedBytes &&
        systemResources.commitLimitBytes - systemResources.committedBytes < base.estimatedPeakRamBytes,
      );
      return {
        mode: {
          ...base,
          warnings,
          warningLevel:
            base.warningLevel === "DANGER" || commitDanger
              ? ("DANGER" as const)
              : warnings.length
                ? ("WARNING" as const)
                : base.warningLevel,
        },
        policy,
      };
    };
    const low = enrichMode(estimate.modeEstimates.lowDisk ?? estimate.modeEstimates.lowMemory, lowPolicy);
    const normal = enrichMode(estimate.modeEstimates.balanced ?? estimate.modeEstimates.normal, normalPolicy);
    const high = enrichMode(estimate.modeEstimates.highSpeed ?? estimate.modeEstimates.normal, highSpeedPolicy);
    const selected = resourceProfile === "LOW_DISK" ? low : resourceProfile === "HIGH_SPEED" ? high : normal;
    const estimatedNextTempJobBytes = Math.max(
      1,
      selected.policy.estimatedWorkingBytesPerJob ??
        Math.ceil(
          (selected.mode.diskBreakdown?.concurrentPartialPeakBytes ?? selected.mode.estimatedTemporaryBytes) /
            Math.max(1, selected.policy.maximumParallelJobs),
        ),
    );
    const breakdown = selected.mode.diskBreakdown;
    const outputHardRequiredBytes = selected.mode.estimatedOutputBytes + estimate.minimumReserveBytes;
    const admission = evaluateRenderTempPreflight(
      tempLocationStatuses,
      estimatedNextTempJobBytes,
      request.tempLocationSelection ?? defaults.tempLocationSelection ?? "AUTO",
      breakdown?.currentOutputFreeBytes ?? systemResources.outputDriveFreeBytes,
      outputHardRequiredBytes,
      path.parse(outputPath).root.toUpperCase(),
      selected.mode.estimatedOutputBytes,
      estimate.minimumReserveBytes,
    );
    const { selectedTemp, outputVolumeCanRender } = admission;
    const multiVolumeWarnings = [...selected.mode.warnings];
    if (!selectedTemp) multiVolumeWarnings.push("沒有任何單一 Render TEMP 磁碟可在保留安全空間後容納下一個工作。");
    if (admission.sharedVolumeConflict)
      multiVolumeWarnings.push(
        "TEMP 與 Final Output 位於同一磁碟時，必須同時容納下一工作與成品，不能分開計算可用空間。",
      );
    if (!outputVolumeCanRender) multiVolumeWarnings.push("Final Output 磁碟空間不足；TEMP 備援不會改變成品路徑。");
    return {
      ...estimate,
      estimatedTemporaryBytes: selected.mode.estimatedTemporaryBytes,
      estimatedRenderTimeMs: selected.mode.estimatedRenderTimeMs,
      estimatedFreeAfterBytes: selected.mode.estimatedFreeAfterBytes,
      canRender: admission.canRender,
      warning: multiVolumeWarnings.join(" ") || undefined,
      modeEstimates: {
        lowMemory: low.mode,
        normal: normal.mode,
        lowDisk: low.mode,
        balanced: normal.mode,
        highSpeed: high.mode,
      },
      systemResources,
      runtimePolicy: selected.policy,
      hardwareCapabilities: await renderHardware.getCapabilities(),
      tempLocationStatuses,
      selectedTempLocationId: selectedTemp?.locationId,
      estimatedNextTempJobBytes,
      outputVolumeCanRender,
    };
  };
  ipcMain.handle("render-temp:choose", (event) =>
    withRenderAdmission(async () => {
      const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
      const current = userPreferences.snapshot().renderDefaults.renderTemporaryFolder ?? app.getPath("temp");
      const options: Electron.OpenDialogOptions = {
        title: "選擇 Render Temporary Folder",
        defaultPath: current,
        properties: ["openDirectory", "createDirectory"],
      };
      const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      if (result.canceled || !result.filePaths[0]) return null;
      const validated = await validateRenderTemporaryFolder(result.filePaths[0]);
      const currentLocations = userPreferences.snapshot().renderDefaults.tempLocations ?? [];
      const nextLocations = currentLocations.length
        ? currentLocations.map((item) => (item.role === "PRIMARY" ? { ...item, path: validated.path } : item))
        : [{ id: "primary", path: validated.path, role: "PRIMARY" as const, enabled: true, allowFallback: true }];
      await userPreferences.setRenderTempLocations(nextLocations);
      await userPreferences.update({ renderDefaults: { renderTemporaryFolder: validated.path } });
      return validated;
    }),
  );
  ipcMain.handle("render-temp:validate", async (_event, targetPath: string) => {
    if (concatJobs.busy || renderAdmission.busy) throw new Error("轉檔進行中，暫時不能切換 Render Temporary Folder。");
    return validateRenderTemporaryFolder(targetPath);
  });
  ipcMain.handle("render-temp:list", async (): Promise<RenderTempLocationStatus[]> => {
    const locations = userPreferences.snapshot().renderDefaults.tempLocations ?? [];
    return Promise.all(
      locations.map(async (config) => {
        try {
          const disk = await validateRenderTemporaryFolder(config.path);
          return describeRenderTempLocation({ config, freeBytes: disk.freeBytes, capacityBytes: disk.capacityBytes });
        } catch {
          return describeRenderTempLocation({ config, freeBytes: 0, capacityBytes: 0, writable: false });
        }
      }),
    );
  });
  ipcMain.handle("render-temp:choose-location", async (event) => {
    if (concatJobs.busy || renderAdmission.busy) throw new Error("轉檔進行中，暫時不能切換 Render TEMP。");
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: "選擇 Render TEMP 資料夾",
      defaultPath: app.getPath("temp"),
      properties: ["openDirectory", "createDirectory"],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    return validateRenderTemporaryFolder(result.filePaths[0]);
  });
  ipcMain.handle("render-temp:set-locations", (_event, locations: RenderTempLocationConfig[]) =>
    withRenderAdmission(async () => {
      for (const item of locations) await validateRenderTemporaryFolder(item.path);
      await userPreferences.setRenderTempLocations(locations);
      const primary = locations.find((item) => item.role === "PRIMARY");
      if (primary) await userPreferences.update({ renderDefaults: { renderTemporaryFolder: primary.path } });
      // setRenderTempLocations has just stored the list; the renderer-facing API promises a non-undefined array.
      return userPreferences.snapshot().renderDefaults.tempLocations as RenderTempLocationConfig[];
    }),
  );
  ipcMain.handle("render-temp:reveal", () => {
    const target = userPreferences.snapshot().renderDefaults.renderTemporaryFolder ?? app.getPath("temp");
    electronShell.openPath(target);
  });
  ipcMain.handle("render-temp:reveal-registered", async (_event, requestedPath: string) => {
    if (typeof requestedPath !== "string" || !path.isAbsolute(requestedPath)) throw new Error("TEMP 路徑無效。");
    const requested = path.resolve(requestedPath);
    const registered = userPreferences.snapshot().renderDefaults.tempLocations ?? [];
    const root = registered
      .map((item) => path.resolve(item.path))
      .find(
        (candidate) =>
          requested.toLowerCase() === candidate.toLowerCase() ||
          requested.toLowerCase().startsWith(candidate.toLowerCase() + path.sep),
      );
    if (!root) throw new Error("只能開啟已登錄 TEMP 內的資料夾。");
    const item = await stat(requested).catch(() => undefined);
    const folder = item?.isDirectory() ? requested : path.dirname(requested);
    const result = await electronShell.openPath(folder);
    if (result) throw new Error(`無法開啟 TEMP 資料夾：${result}`);
  });
  ipcMain.handleProject("audio-preview:create", async (_event, request: AudioPreviewRequest) => {
    audioPreviewController?.abort();
    const controller = new AbortController();
    audioPreviewController = controller;
    try {
      return await audioPreviews.create(request, controller.signal);
    } finally {
      if (audioPreviewController === controller) audioPreviewController = undefined;
    }
  });
  ipcMain.handle("audio-preview:cancel", () => audioPreviewController?.abort());
  ipcMain.handle("concat:choose-output", async (event, suggestedName: string) => {
    if (admission.switching) throw new Error("專案正在切換，請稍後再試。");
    const context = store.getProjectContext();
    for (const [token, item] of outputTokens) {
      if (Date.now() - item.createdAt > 30 * 60 * 1000) outputTokens.delete(token);
    }
    const fileName = safePreviewFileName(suggestedName);
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.SaveDialogOptions = {
      title: "儲存串連預覽影片",
      defaultPath: path.join(userPreferences.getLastDirectory("PREVIEW_OUTPUT", app.getPath("videos")), fileName),
      filters: [{ name: "MP4 影片", extensions: ["mp4"] }],
      properties: ["showOverwriteConfirmation", "createDirectory"],
    };
    const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    const outputPath =
      path.extname(result.filePath).toLowerCase() === ".mp4" ? result.filePath : `${result.filePath}.mp4`;
    await userPreferences.rememberDirectory("PREVIEW_OUTPUT", outputPath);
    const token = randomUUID();
    if (admission.switching || !store.isCurrentProjectContext(context))
      throw new Error("選擇輸出位置期間已切換專案，請重新選擇。");
    outputTokens.set(token, { outputPath, createdAt: Date.now(), allowOverwrite: true, context });
    return { token, displayPath: outputPath };
  });
  ipcMain.handle("concat:prepare-output", async (_event, suggestedName: string) => {
    if (admission.switching) throw new Error("專案正在切換，請稍後再試。");
    const context = store.getProjectContext();
    for (const [token, item] of outputTokens)
      if (Date.now() - item.createdAt > 30 * 60 * 1000) outputTokens.delete(token);
    const fallbackDirectory = app.getPath("videos");
    const preferredDirectory = userPreferences.getLastDirectory("PREVIEW_OUTPUT", fallbackDirectory);
    const preferredState = await stat(preferredDirectory).catch(() => undefined);
    const directory = preferredState?.isDirectory() ? preferredDirectory : fallbackDirectory;
    await mkdir(directory, { recursive: true });
    const outputPath = await nextAvailableOutputPath(directory, safePreviewFileName(suggestedName));
    const token = randomUUID();
    if (admission.switching || !store.isCurrentProjectContext(context))
      throw new Error("選擇輸出位置期間已切換專案，請重新選擇。");
    outputTokens.set(token, { outputPath, createdAt: Date.now(), allowOverwrite: false, context });
    return { token, displayPath: outputPath, automatic: true };
  });
  ipcMain.handleProject("concat:estimate", async (_event, request: ConcatRenderEstimateRequest) => {
    if (!request || typeof request.outputToken !== "string") throw new Error("轉檔預估要求格式無效。");
    const selectedOutput = outputTokens.get(request.outputToken);
    if (
      !selectedOutput ||
      !store.isCurrentProjectContext(selectedOutput.context) ||
      Date.now() - selectedOutput.createdAt > 30 * 60 * 1000
    )
      throw new Error("輸出位置授權已失效，請重新選擇儲存位置。");
    if (!RENDER_RESOLUTIONS.has(request.resolution)) throw new Error("預估解析度無效。");
    if (!RENDER_CODECS.has(request.videoCodec)) throw new Error("預估影片格式無效。");
    return estimateConcatWithSystem(selectedOutput.outputPath, request);
  });
  ipcMain.handle("render-hardware:get", async (_event, force = false) =>
    renderHardware.getCapabilities(force === true),
  );
  ipcMain.handle("render-benchmark:run", async () => {
    if (concatJobs.busy || renderAdmission.busy) throw new Error("目前已有 App 轉檔進行中，效能測試不會搶用資源。");
    // Claim the same render admission renders use, before the first await, so a
    // second benchmark or a render cannot run alongside it.
    return withRenderAdmission(async () => {
      const releasePowerGuard = renderPowerGuard.acquire();
      try {
        return await renderBenchmark.run();
      } finally {
        releasePowerGuard();
      }
    });
  });
  const publishConcatProgress = (progress: import("../../shared/domain").ConcatRenderProgress) => {
    renderCommands.updateProgress(progress);
    for (const window of BrowserWindow.getAllWindows())
      if (!window.isDestroyed()) sendIpcEvent(window.webContents, "concat:progress", progress);
  };

  const withConcatJob = async <T>(operation: (job: JobLifecycle) => Promise<T>) => {
    const job = concatJobs.begin("CONCAT_RENDER");
    try {
      job.transition("PREFLIGHT");
      return await operation(job);
    } catch (error) {
      // A preflight throw (including a cancel before RUNNING) has not finished the job yet.
      concatJobs.finish(job, concatOutcome(error));
      throw error;
    } finally {
      concatJobs.finish(job, "FAILED");
    }
  };
  const assertRenderNotCancelled = (job: JobLifecycle) => {
    if (job.signal.aborted) throw new DOMException("轉檔準備已取消。", "AbortError");
  };
  const concatOutcome = (error: unknown): TerminalJobState =>
    error instanceof Error && error.name === "AbortError" ? "CANCELLED" : "FAILED";
  // Progress from a job that is no longer the active one (late event) is dropped.
  const concatProgressSink =
    (job: JobLifecycle, backgroundJobId: string) => (progress: import("../../shared/domain").ConcatRenderProgress) => {
      if (!job.isCurrent) return;
      updateBackgroundJob(backgroundJobId, {
        percent: progress.percent,
        detail: progress.currentSegment ?? progress.phase,
        attemptElapsedMs: progress.attemptElapsedMs,
        cumulativeElapsedMs: progress.cumulativeElapsedMs,
      });
      publishConcatProgress(progress);
    };
  const executeConcatStartUnlocked = async (request: ConcatRenderRequest, job: JobLifecycle) => {
    if (!request || typeof request.outputToken !== "string") throw new Error("串連預覽要求格式無效。");
    const selectedOutput = outputTokens.get(request.outputToken);
    if (
      !selectedOutput ||
      !store.isCurrentProjectContext(selectedOutput.context) ||
      Date.now() - selectedOutput.createdAt > 30 * 60 * 1000
    ) {
      throw new Error("輸出位置授權已失效，請重新選擇儲存位置。");
    }
    if (!selectedOutput.allowOverwrite && (await stat(selectedOutput.outputPath).catch(() => undefined))) {
      throw new Error("自動產生的檔名已被其他程式使用，請按『重新產生檔名』後再試；既有檔案不會被覆寫。");
    }
    if (
      !RENDER_RESOLUTIONS.has(request.resolution) ||
      (request.videoCodec !== undefined && !RENDER_CODECS.has(request.videoCodec))
    )
      throw new Error("轉檔解析度或影片格式無效。");
    validateShortsBgm(request, store.getProject());
    const renderDefaults = userPreferences.snapshot().renderDefaults;
    request.tempLocations = structuredClone(
      renderDefaults.tempLocations ?? [
        {
          id: "primary",
          path: renderDefaults.renderTemporaryFolder ?? app.getPath("temp"),
          role: "PRIMARY",
          enabled: true,
          allowFallback: true,
        },
      ],
    );
    request.tempLocationSelection = request.tempLocationSelection ?? renderDefaults.tempLocationSelection ?? "AUTO";
    request.renderTemporaryFolder =
      request.tempLocations.find((item) => item.role === "PRIMARY")?.path ?? request.tempLocations[0]?.path;
    const preflight = await estimateConcatWithSystem(selectedOutput.outputPath, {
      outputToken: request.outputToken,
      expectedDurationMs: request.estimatedDurationMs ?? 0,
      resolution: request.resolution,
      videoCodec: request.videoCodec ?? "H264",
      lowMemorySegmented: request.lowMemorySegmented,
      highSpeedMode: request.highSpeedMode,
      resourceProfile: request.resourceProfile,
      maximumRenderRamGiB: request.maximumRenderRamGiB,
      maximumRenderTempGiB: request.maximumRenderTempGiB,
      tempLocations: request.tempLocations,
      tempLocationSelection: request.tempLocationSelection,
      orderedAssetIds: request.orderedAssetIds,
      clipSelections: request.clipSelections,
      transitionSeconds: request.transitionSeconds,
      generatedInputCount: request.mainStartCard ? 1 : 0,
    });
    assertRenderNotCancelled(job);
    if (!preflight.canRender) throw new Error(preflight.warning ?? "輸出磁碟空間不足 1 GB，本次不會開始轉檔。");
    // Checkpoint metadata is small, but its initial work root must still be
    // reachable. An offline/full primary must not prevent a new C: fallback
    // job from starting before the per-segment scheduler even runs.
    request.renderTemporaryFolder =
      preflight.tempLocationStatuses?.find((location) => location.id === preflight.selectedTempLocationId)?.path ??
      request.renderTemporaryFolder;
    const selectedProfile = resourceProfileFromLegacy(request);
    const selectedMode =
      selectedProfile === "LOW_DISK"
        ? (preflight.modeEstimates.lowDisk ?? preflight.modeEstimates.lowMemory)
        : selectedProfile === "HIGH_SPEED"
          ? (preflight.modeEstimates.highSpeed ?? preflight.modeEstimates.normal)
          : (preflight.modeEstimates.balanced ?? preflight.modeEstimates.normal);
    if (selectedMode.warnings.length && request.resourceWarningAcknowledged !== true) {
      throw new Error(`RESOURCE_WARNING_CONFIRMATION_REQUIRED\n${selectedMode.warnings.join("\n")}`);
    }
    outputTokens.delete(request.outputToken);
    request.runtimePolicy = preflight.runtimePolicy;
    request.estimatedPeakDiskBytes =
      selectedMode.diskBreakdown?.peakWorkingBytes ?? selectedMode.estimatedTemporaryBytes;
    request.estimatedFinalOutputBytes = selectedMode.estimatedOutputBytes;
    postSuccessPower.cancel("偵測到新的轉檔工作；已取消先前排定的電源動作。");
    if (!job.transition("RUNNING")) throw new DOMException("轉檔準備已取消。", "AbortError");
    const releasePowerGuard = renderPowerGuard.acquire();
    const backgroundJobId = beginBackgroundJob("CONCAT_RENDER", "片頭／正片預覽產出");
    let successfulResult: import("../../shared/domain").ConcatRenderResult | undefined;
    try {
      renderCommands.markStarting(request);
      const result = await concatRenderer.render(
        request,
        selectedOutput.outputPath,
        job.signal,
        concatProgressSink(job, backgroundJobId),
        { allowOverwrite: selectedOutput.allowOverwrite },
      );
      await registerCompletedRender(outputHistory, result, store.getProject().name, store.getProject().id);
      finishBackgroundJob(backgroundJobId, result.cancelled ? "CANCELLED" : "COMPLETED", {
        detail: result.cancelled ? "使用者取消，已保留可播放結尾" : result.outputPath,
      });
      concatJobs.finish(job, result.cancelled ? "CANCELLED" : "COMPLETED");
      renderCommands.markTerminal(result);
      if (!result.historyWarning && completedRenderQualifies(result)) successfulResult = result;
      return result;
    } catch (error) {
      finishBackgroundJob(
        backgroundJobId,
        error instanceof Error && error.name === "AbortError" ? "CANCELLED" : "FAILED",
        { error: error instanceof Error ? error.message : String(error) },
      );
      concatJobs.finish(job, concatOutcome(error));
      renderCommands.markFailed(error);
      throw error;
    } finally {
      concatJobs.finish(job, "FAILED");
      releasePowerGuard();
      if (successfulResult)
        notifyPowerSuccess(
          "RENDER_SUCCESS",
          userPreferences.snapshot().renderDefaults.postSuccessPower ?? {
            enabled: false,
            trigger: "RENDER_SUCCESS",
            action: "SHUTDOWN",
          },
        );
    }
  };
  const executeConcatStart = (request: ConcatRenderRequest) =>
    withRenderAdmission(() => withConcatJob((job) => executeConcatStartUnlocked(request, job)), true);
  ipcMain.handle("concat:start", (_event, request: ConcatRenderRequest) => executeConcatStart(request));
  ipcMain.handle("remote-control:prepare-render", async (_event, request: ConcatRenderRequest) => {
    if (renderAdmission.busy || admission.switching) throw new Error("目前不能準備遠端轉檔。");
    if (!request || typeof request.outputToken !== "string") throw new Error("遠端準備轉檔的要求格式無效。");
    const selectedOutput = outputTokens.get(request.outputToken);
    if (
      !selectedOutput ||
      !store.isCurrentProjectContext(selectedOutput.context) ||
      Date.now() - selectedOutput.createdAt > 30 * 60 * 1000
    )
      throw new Error("請先在 Windows 端選擇仍有效的輸出位置。");
    if (!RENDER_RESOLUTIONS.has(request.resolution)) throw new Error("轉檔解析度無效。");
    validateShortsBgm(request, store.getProject());
    return renderCommands.prepare(request, selectedOutput.outputPath);
  });
  ipcMain.handle("remote-control:clear-prepared-render", () => renderCommands.clearPrepared());
  ipcMain.handleProject("concat:resume-offer", () => concatRenderer.getResumeOffer());
  ipcMain.handleProject("concat:analyze-resume", async (_event, checkpointId: string) => {
    if (typeof checkpointId !== "string" || !/^[a-f0-9-]{8,80}$/i.test(checkpointId))
      throw new Error("續轉識別碼無效。");
    return concatRenderer.analyzeResumeCompatibility(
      checkpointId,
      userPreferences.snapshot().renderDefaults.tempLocations ?? [],
    );
  });
  ipcMain.handleProject("concat:analyze-resume-storage", async (_event, checkpointId: string) => {
    if (typeof checkpointId !== "string" || !/^[a-f0-9-]{8,80}$/i.test(checkpointId))
      throw new Error("續轉識別碼無效。");
    return concatRenderer.analyzeResumeStorage(
      checkpointId,
      userPreferences.snapshot().renderDefaults.tempLocations ?? [],
    );
  });
  ipcMain.handle("concat:execute-resume-storage-plan", (_event, request: ExecuteResumeStoragePlanRequest) =>
    withRenderAdmission(async () => {
      if (
        !request ||
        typeof request.checkpointId !== "string" ||
        typeof request.planId !== "string" ||
        !Array.isArray(request.artifactIds)
      )
        throw new Error("空間最佳化要求格式無效。");
      return concatRenderer.executeResumeStoragePlan(
        request.checkpointId,
        request.planId,
        request.artifactIds,
        userPreferences.snapshot().renderDefaults.tempLocations ?? [],
      );
    }),
  );
  ipcMain.handle("concat:scan-remap-artifacts", (_event, checkpointId: string) =>
    withRenderAdmission(async () => {
      if (typeof checkpointId !== "string" || !/^[a-f0-9-]{8,80}$/i.test(checkpointId))
        throw new Error("續轉識別碼無效。");
      return concatRenderer.scanAndRemapManuallyMovedArtifacts(
        checkpointId,
        userPreferences.snapshot().renderDefaults.tempLocations ?? [],
      );
    }),
  );
  ipcMain.handleProject("render-temp:analyze-artifacts", async () => {
    const offer = await concatRenderer.getResumeOffer();
    const roots = (userPreferences.snapshot().renderDefaults.tempLocations ?? []).map((item) => item.path);
    const known = !offer
      ? {
          capturedAt: new Date().toISOString(),
          roots,
          items: [],
          totalBytes: 0,
          immediatelyReclaimableBytes: 0,
          movableBytes: 0,
        }
      : (
          await concatRenderer.analyzeResumeStorage(
            offer.checkpointId,
            userPreferences.snapshot().renderDefaults.tempLocations ?? [],
          )
        ).inventory;
    return scanRegisteredTemporaryArtifacts(
      roots,
      known,
      store.getProject().sources.map((asset) => asset.sourcePath),
    );
  });
  ipcMain.handle(
    "render-temp:execute-artifact-actions",
    async (_event, request: ExecuteTemporaryArtifactActionsRequest) => {
      if (concatJobs.busy || renderAdmission.busy) throw new Error("轉檔進行中，不能清理或搬移 TEMP Artifact。");
      if (!request || !Array.isArray(request.artifactIds) || !request.artifactIds.length)
        throw new Error("未選擇要處理的 TEMP Artifact。");
      // The generic inventory currently exposes protected Resume artifacts only.
      // Deletion/move becomes available only when a fresh analyzer can prove the
      // item is independent; never accept a renderer-supplied path or status.
      throw new Error("所選 TEMP Artifact 目前沒有可安全執行的獨立清理證據，已全部保留。");
    },
  );
  ipcMain.handle("concat:discard-resume", (_event, checkpointId: string) =>
    withRenderAdmission(async () => {
      if (typeof checkpointId !== "string" || !/^[a-f0-9-]{8,80}$/i.test(checkpointId))
        throw new Error("續轉識別碼無效。");
      await concatRenderer.discardResume(checkpointId);
    }),
  );
  ipcMain.handle("concat:remap-resume", (_event, request: RenderCheckpointRemapRequest) =>
    withRenderAdmission(async () => {
      if (!request || typeof request.checkpointId !== "string") throw new Error("重新對應要求格式無效。");
      const target = await validateRenderTemporaryFolder(request.toRoot);
      const remappedSegmentCount = await concatRenderer.remapResumeSegments(
        request.checkpointId,
        request.fromRoot,
        target.path,
      );
      return { ...request, toRoot: target.path, remappedSegmentCount };
    }),
  );
  ipcMain.handle("concat:discard-video-master", () =>
    withRenderAdmission(() => concatRenderer.discardReusableVideoMaster()),
  );
  const executeConcatResumeUnlocked = async (checkpointId: string, job: JobLifecycle) => {
    if (typeof checkpointId !== "string" || !/^[a-f0-9-]{8,80}$/i.test(checkpointId))
      throw new Error("續轉識別碼無效。");
    const resumeDefaults = userPreferences.snapshot().renderDefaults;
    const storage = await concatRenderer.analyzeResumeStorage(checkpointId, resumeDefaults.tempLocations ?? []);
    assertRenderNotCancelled(job);
    if (!storage.canResumeWithoutCleanup) {
      const shortfall = (storage.plan.shortfallBytes / 1024 ** 3).toFixed(1);
      throw new Error(
        storage.plan.action === "PROPOSE_MOVE" || storage.plan.action === "PROPOSE_CLEANUP"
          ? `APP_PREEMPTIVE_DISK_PAUSE：續轉前需要確認 TEMP 最佳化方案（目前同時峰值尚缺約 ${shortfall} GB）。`
          : `APP_PREEMPTIVE_DISK_PAUSE：目前沒有可安全執行的空間方案（同時峰值尚缺約 ${shortfall} GB）；checkpoint 與完成片段均已保留。`,
      );
    }
    const offer = await concatRenderer.getResumeOffer();
    assertRenderNotCancelled(job);
    postSuccessPower.cancel("偵測到新的續轉工作；已取消先前排定的電源動作。");
    if (!job.transition("RUNNING")) throw new DOMException("轉檔準備已取消。", "AbortError");
    const releasePowerGuard = renderPowerGuard.acquire();
    const backgroundJobId = beginBackgroundJob("CONCAT_RENDER", "從 checkpoint 續轉片頭／正片預覽");
    let successfulResult: import("../../shared/domain").ConcatRenderResult | undefined;
    try {
      renderCommands.markResuming(offer?.mode ?? "NORMAL");
      const result = await concatRenderer.resume(
        checkpointId,
        job.signal,
        concatProgressSink(job, backgroundJobId),
        resumeDefaults.tempLocations,
        resumeDefaults.tempLocationSelection ?? "AUTO",
      );
      await registerCompletedRender(outputHistory, result, store.getProject().name, store.getProject().id);
      finishBackgroundJob(backgroundJobId, result.cancelled ? "CANCELLED" : "COMPLETED", {
        detail: result.cancelled ? "使用者取消，已清除本次續轉工作" : result.outputPath,
      });
      concatJobs.finish(job, result.cancelled ? "CANCELLED" : "COMPLETED");
      renderCommands.markTerminal(result);
      if (!result.historyWarning && completedRenderQualifies(result)) successfulResult = result;
      return result;
    } catch (error) {
      finishBackgroundJob(
        backgroundJobId,
        error instanceof Error && error.name === "AbortError" ? "CANCELLED" : "FAILED",
        { error: error instanceof Error ? error.message : String(error) },
      );
      concatJobs.finish(job, concatOutcome(error));
      renderCommands.markFailed(error);
      throw error;
    } finally {
      concatJobs.finish(job, "FAILED");
      releasePowerGuard();
      if (successfulResult)
        notifyPowerSuccess(
          "RENDER_SUCCESS",
          userPreferences.snapshot().renderDefaults.postSuccessPower ?? {
            enabled: false,
            trigger: "RENDER_SUCCESS",
            action: "SHUTDOWN",
          },
        );
    }
  };
  const executeConcatResume = (checkpointId?: string) =>
    withRenderAdmission(
      () =>
        withConcatJob(async (job) => {
          const id = checkpointId ?? (await concatRenderer.getResumeOffer())?.checkpointId;
          assertRenderNotCancelled(job);
          if (!id) throw new Error("目前沒有可續轉的 checkpoint。");
          return executeConcatResumeUnlocked(id, job);
        }),
      true,
    );
  ipcMain.handle("concat:resume", (_event, checkpointId: string) => executeConcatResume(checkpointId));
  renderCommands.setHandlers({
    startPrepared: executeConcatStart,
    resumeCheckpoint: () => executeConcatResume(),
    cancel: async () => void concatJobs.cancelActive("USER_CANCEL"),
  });
  ipcMain.handle("concat:cancel", () => void concatJobs.cancelActive("USER_CANCEL"));
  ipcMain.handle("concat:reveal", async (_event, jobId: string) => {
    const output = await outputHistory.get(jobId);
    electronShell.showItemInFolder(output.outputPath);
  });
  ipcMain.handle("concat:play", async (_event, jobId: string) => {
    const output = await outputHistory.get(jobId);
    const result = await externalPlayers.openFile(output.outputPath);
    if (result.status === "USE_INTERNAL") throw new Error(result.message ?? "無法啟動外部播放器。");
    return result;
  });
  ipcMain.handle("output-history:copy-path", async (_event, jobId: string) => {
    const output = await outputHistory.get(jobId);
    clipboard.writeText(output.outputPath);
  });
  ipcMain.handle("output-history:get", () => outputHistory.snapshot());
  ipcMain.handle("output-history:choose-existing", async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: "加入以前產出的 MP4 預覽檔",
      defaultPath: userPreferences.getLastDirectory("OUTPUT_HISTORY", app.getPath("videos")),
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "MP4 影片", extensions: ["mp4"] }],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length)
      return { cancelled: true, addedCount: 0, duplicateCount: 0, errors: [], history: await outputHistory.snapshot() };
    await userPreferences.rememberDirectory("OUTPUT_HISTORY", result.filePaths[0]);
    return outputHistory.importExisting(result.filePaths);
  });
  ipcMain.handle("output-history:remove-record", (_event, jobId: string) => outputHistory.removeRecord(jobId));
  ipcMain.handle("output-history:confirm-identity", (_event, jobId: string) => outputHistory.confirmIdentity(jobId));
  return { hasActiveAudioPreview: () => Boolean(audioPreviewController) };
}
