import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import {
  usesAiVoice,
  voiceModelProblem,
  type BgmImportResult,
  type ProjectManifest,
  type SubtitleCue,
  type UserPreferences,
} from "../../shared/domain";
import type { IpcArgs, IpcChannel, IpcResult } from "../../shared/ipc-contract";
import { buildInsertionAudioPlan, photoSoundWarning, usesPhotoSound } from "../../shared/insertion-audio-plan";
import { isLocalAbsolutePath } from "../../shared/local-path";
import { selectedModeEstimate, suggestedFileName } from "../../shared/render-request";
import { projectScopeNeedsReview } from "../../shared/subtitle-review-state";
import { projectSubtitleSnapshotToken } from "../../shared/subtitle-snapshot-token";
import { buildTimelinePlan } from "../../shared/timeline-plan";
import { hasUnsavedUserEdits } from "../../shared/unsaved-edits";
import type { ProjectFileActions } from "../ipc/project";
import type { ProjectStore } from "../services/project-store";
import type { RenderCommandState } from "../services/render-command-state";
import type { CommandHandlers } from "./command-registry";
import { planRender, type RenderChoices } from "./render-plan";

export interface AppCommandDeps {
  store: Pick<ProjectStore, "getProject" | "getEditVersion" | "getProjectFileState" | "getHistoryState" | "getAsset">;
  preferences: () => UserPreferences;
  renderCommands: Pick<
    RenderCommandState,
    "snapshot" | "prepare" | "startPrepared" | "requestPause" | "resumeCheckpoint" | "cancel"
  >;
  /** Runs the same handler the window uses, with the same argument checks and project admission. */
  invoke: <C extends IpcChannel>(channel: C, ...args: IpcArgs<C>) => Promise<IpcResult<C>>;
  files: ProjectFileActions & { importMusic: (paths: string[]) => Promise<BgmImportResult> };
}

function localPath(value: string): string {
  if (!isLocalAbsolutePath(value)) throw new Error(`「${value}」不是這台電腦上的絕對路徑；不支援網路路徑。`);
  return path.resolve(value);
}

/** What an agent or phone needs to plan an edit, without the full project file. */
function describeProject(project: ProjectManifest) {
  const plan = buildTimelinePlan(project);
  const startOf = new Map<string, number>();
  for (const piece of plan.clips)
    if (!piece.mediaInsertionId && !startOf.has(piece.assetId)) startOf.set(piece.assetId, piece.outputStartMs);
  const describe = (id: string) => {
    const asset = project.sources.find((item) => item.id === id);
    if (!asset) return { clipId: id, fileName: "（找不到素材）" };
    const photo = asset.kind === "IMAGE";
    return {
      clipId: asset.id,
      fileName: asset.fileName,
      kind: asset.kind,
      ...(photo
        ? { durationMs: asset.imageDurationMs }
        : {
            sourceDurationMs: asset.mediaInfo?.durationMs,
            inMs: asset.previewRange?.inMs ?? 0,
            outMs: asset.previewRange?.outMs ?? asset.mediaInfo?.durationMs,
            cutRanges: (asset.mainExclusionRanges ?? []).map(({ startMs, endMs }) => ({ startMs, endMs })),
            volumeSegments: (asset.volumeSegments ?? []).map(({ startMs, endMs, volumePercent }) => ({
              startMs,
              endMs,
              volumePercent,
            })),
          }),
      ...(startOf.has(id) ? { outputStartMs: startOf.get(id) } : {}),
      ...(asset.metadataError ? { problem: asset.metadataError } : {}),
    };
  };
  const excluded = new Set(project.excludedMainAssetIds);
  return {
    name: project.name,
    updatedAt: project.updatedAt,
    outputDurationMs: plan.durationMs,
    transitionSeconds: project.timelineTransitionSeconds,
    photoSoundDelayMs: project.photoSoundDelayMs ?? 0,
    clips: project.timelineOrder.filter((id) => !excluded.has(id)).map(describe),
    pendingClips: project.pendingAssetIds.filter((id) => !excluded.has(id)).map(describe),
    removedClips: project.excludedMainAssetIds.map(describe),
    insertedClips: project.mediaInsertions.map((item) => ({
      intoClipId: item.anchorVideoAssetId,
      clipId: item.insertedAssetId,
      atMs: item.atMs,
      inMs: item.sourceInMs,
      outMs: item.sourceOutMs,
    })),
    introClipCount: project.introSegments.length,
    music: project.bgmTracks.map((track) => ({
      trackId: track.id,
      fileName: track.fileName,
      volumePercent: track.volumePercent,
      timelineInMs: track.timelineInMs,
      timelineOutMs: track.timelineOutMs,
    })),
    subtitleCount: project.subtitleCues.length,
  };
}

export function createAppCommands(deps: AppCommandDeps): CommandHandlers {
  const { store, renderCommands, invoke, files } = deps;

  const overview = () => {
    const { canUndo, canRedo } = store.getHistoryState();
    return {
      ...describeProject(store.getProject()),
      version: store.getEditVersion(),
      filePath: store.getProjectFileState().filePath,
      canUndo,
      canRedo,
    };
  };
  /** Runs one edit and answers with the project as it is now, so the caller never has to guess the result. */
  const edit = async (args: { expectedVersion?: string }, run: () => Promise<unknown>) => {
    if (args.expectedVersion !== undefined && args.expectedVersion !== store.getEditVersion())
      throw new Error("專案剛才在別處已經改過，這次沒有執行。請先看最新的內容（project_get）再決定。");
    await run();
    return overview();
  };
  const copyClip = async (args: { clipId: string; expectedVersion?: string }, splitAtMs?: number) => {
    let addedClipId: string | undefined;
    const project = await edit(args, async () => {
      addedClipId = (await invoke("project:copy-asset", args.clipId, splitAtMs)).assetId;
    });
    return { addedClipId, project };
  };
  const assertNothingUnsaved = () => {
    const { filePath, notWrittenBack } = store.getProjectFileState();
    if (notWrittenBack)
      throw new Error(
        "專案檔目前還沒有這些修改（檔案的磁碟曾經離線），請先讓使用者接回磁碟並儲存，或用 project_save_as。",
      );
    if (!filePath && hasUnsavedUserEdits(store.getProject()))
      throw new Error("目前的專案有內容但還沒存成檔案，請先用 project_save_as。");
  };

  const checkRender = async (choices: RenderChoices) => {
    const plan = planRender(store.getProject(), deps.preferences(), choices);
    const output = await invoke("concat:prepare-output", suggestedFileName(plan.settings.isMain ? "CONCAT" : "INTRO"));
    const estimate = await invoke("concat:estimate", plan.estimateRequest(output.token));
    const mode = selectedModeEstimate(estimate, plan.settings.resourceProfile);
    const { purpose, prependIntro } = plan.settings;
    const soundWarning = usesPhotoSound(buildInsertionAudioPlan(store.getProject(), { purpose, prependIntro }))
      ? photoSoundWarning(await invoke("photo-sound:get-state"))
      : undefined;
    const { audioProtection } = plan.settings;
    const reason = estimate.canRender
      ? audioProtection && usesAiVoice(audioProtection)
        ? voiceModelProblem(await invoke("voice-model:get-status"))
        : undefined
      : (estimate.warning ?? "磁碟空間不足。");
    return {
      plan,
      output,
      report: {
        canRender: reason === undefined,
        ...(reason === undefined ? {} : { reason }),
        warnings: soundWarning ? [...mode.warnings, soundWarning] : mode.warnings,
        outputPath: output.displayPath,
        durationMs: plan.durationMs,
        estimatedBytes: mode.estimatedOutputBytes,
        freeBytes: estimate.currentFreeBytes,
        resolution: plan.settings.resolution,
        videoCodec: plan.settings.videoCodec,
        clipCount: plan.settings.renderItems.length,
        includesIntro: plan.settings.prependIntro,
        burnsSubtitles: plan.settings.subtitleBurnIn.enabled,
      },
    };
  };

  return {
    project_get: overview,
    clip_get: ({ clipId }) => {
      const asset = store.getAsset(clipId);
      if (!asset) throw new Error("找不到這個片段。");
      return asset;
    },
    subtitles_get: () => {
      const project = store.getProject();
      return { token: projectSubtitleSnapshotToken(project), cues: project.subtitleCues };
    },
    media_missing: () => invoke("source:list-missing"),
    jobs_list: () => invoke("background:get-jobs"),
    output_list: () => invoke("output-history:get"),
    render_status: () => renderCommands.snapshot(),
    render_check: async (choices) => (await checkRender(choices)).report,

    project_new: async () => {
      assertNothingUnsaved();
      await invoke("project:new");
      return overview();
    },
    project_open: async (args) => {
      assertNothingUnsaved();
      const { backupNotice } = await files.openProject(localPath(args.path));
      return { ...overview(), ...(backupNotice ? { notice: backupNotice } : {}) };
    },
    project_save_as: async (args) => {
      const target = localPath(args.path);
      if (await stat(target).catch(() => undefined)) throw new Error("這個檔案已經存在，請換一個檔名。");
      await files.saveProjectAs(target);
      return overview();
    },
    undo: (args) => edit(args, () => invoke("project:undo")),
    redo: (args) => edit(args, () => invoke("project:redo")),
    media_import: async ({ paths }) => {
      const {
        project: _project,
        addedAssetIds,
        selectedAssetIds: _selected,
        ...result
      } = await files.importMedia(paths.map(localPath));
      return { ...result, addedClipIds: addedAssetIds, project: overview() };
    },
    media_relink_folder: async (args) => {
      const { project: _project, ...result } = await files.relinkFolder(localPath(args.path));
      return result;
    },
    clip_trim: (args) => edit(args, () => invoke("source:set-preview-range", args.clipId, args.inMs, args.outMs)),
    clip_cut: (args) =>
      edit(args, () =>
        invoke(
          "main:set-exclusion-ranges",
          args.clipId,
          args.ranges.map((range) => ({ id: randomUUID(), ...range })),
        ),
      ),
    clip_move: (args) => edit(args, () => invoke("project:move-asset", args.clipId, args.toIndex)),
    clip_duplicate: (args) => copyClip(args),
    clip_split: (args) => copyClip(args, args.atMs),
    clip_place: (args) =>
      edit(args, () =>
        invoke("project:place-asset", args.clipId, { action: args.position, anchorAssetId: args.anchorClipId }),
      ),
    clip_remove: (args) => edit(args, () => invoke("main:remove-asset", args.clipId)),
    clip_restore: (args) => edit(args, () => invoke("main:restore-asset", args.clipId)),
    clip_set_volume: (args) =>
      edit(args, () =>
        invoke(
          "source:set-volume-segments",
          args.clipId,
          args.segments.map((segment) => ({ id: randomUUID(), ...segment })),
        ),
      ),
    photo_set_duration: (args) => edit(args, () => invoke("source:set-image-duration", args.clipId, args.durationMs)),
    photo_sound_set_delay: (args) => edit(args, () => invoke("project:set-photo-sound-delay", args.delayMs)),
    transition_set: (args) =>
      // Sets the project and the saved preference together; the output window starts from the preference.
      edit(args, () => invoke("preferences:update", { renderDefaults: { transitionSeconds: args.seconds } })),
    music_import: async ({ paths }) => {
      const { project: _project, ...result } = await files.importMusic(paths.map(localPath));
      return { ...result, project: overview() };
    },
    music_set: ({ trackId, expectedVersion, ...changes }) =>
      edit({ expectedVersion }, async () => {
        const track = store.getProject().bgmTracks.find((item) => item.id === trackId);
        if (!track) throw new Error("找不到這首配樂。");
        await invoke("bgm:update", { ...track, ...changes });
      }),
    music_remove: (args) => edit(args, () => invoke("bgm:remove", args.trackId)),
    subtitles_propose: async ({ token, cues }) => {
      const project = store.getProject();
      const existing = project.subtitleCues;
      const changed = new Map<string, SubtitleCue>();
      for (const { id, scope, ...change } of cues) {
        const previous = id === undefined ? undefined : existing.find((cue) => cue.id === id);
        if (id !== undefined && !previous) throw new Error(`找不到 id 為 ${id} 的字幕。`);
        const cueId = id ?? randomUUID();
        changed.set(cueId, {
          ...previous,
          ...change,
          id: cueId,
          timelineScope: scope ?? previous?.timelineScope ?? "MAIN",
          reviewStatus: "DRAFT",
        });
      }
      // Saving subtitles marks their timeline as reviewed, which only the user may do while a re-check is pending.
      for (const scope of new Set([...changed.values()].map((cue) => cue.timelineScope ?? "MAIN")))
        if (existing.some((cue) => (cue.timelineScope ?? "MAIN") === scope) && projectScopeNeedsReview(project, scope))
          throw new Error("現有字幕還沒重新確認。請使用者先在「字幕」頁確認，再提出草稿。");
      const next = [
        ...existing.map((cue) => changed.get(cue.id) ?? cue),
        ...[...changed.values()].filter((cue) => !existing.some((item) => item.id === cue.id)),
      ];
      await invoke("subtitle:set-cues", next, token);
      return { draftCueIds: [...changed.keys()], note: "已存成草稿；使用者在「字幕」頁確認後才會用於輸出。" };
    },

    render_start: async ({ acceptWarnings, ...choices }) => {
      const { plan, output, report } = await checkRender(choices);
      if (!report.canRender) throw new Error(report.reason);
      if (report.warnings.length && !acceptWarnings)
        throw new Error(
          `輸出前有提醒，還沒有開始：\n${report.warnings.map((item) => `• ${item}`).join("\n")}\n確認要繼續時，帶 acceptWarnings: true 再呼叫一次。`,
        );
      renderCommands.prepare(plan.renderRequest(output.token, acceptWarnings === true), output.displayPath);
      await renderCommands.startPrepared();
      return { started: true, ...report };
    },
    render_pause: () => {
      renderCommands.requestPause();
      return renderCommands.snapshot();
    },
    render_resume: async () => {
      await renderCommands.resumeCheckpoint();
      return renderCommands.snapshot();
    },
    render_cancel: async () => {
      await renderCommands.cancel();
      return renderCommands.snapshot();
    },
  };
}
