import type { SubtitleGenerationScope, SubtitleTimelineScope } from "../../../shared/domain";
import { cueScope, fileName } from "./helpers";
import type { useStudioState } from "./useStudioState";
import type { useCuePersistence } from "./useCuePersistence";
import { useConfirm } from "../../ui/ConfirmProvider";

type FromStudioState = ReturnType<typeof useStudioState>;
type FromCuePersistence = ReturnType<typeof useCuePersistence>;

/** Scope, style, SRT import/export, AI draft files and standalone workspaces. */
export function useSubtitleFiles(
  ctx: Pick<
    FromStudioState,
    | "busy"
    | "cues"
    | "localDirty"
    | "projectAiCheckEnabled"
    | "savedDraftToken"
    | "scope"
    | "selected"
    | "selectedScopes"
    | "setAnalysisVideo"
    | "setBusy"
    | "setCursor"
    | "setError"
    | "setExporting"
    | "setNotice"
    | "setSavedDraftToken"
    | "setScope"
    | "setSelectedId"
    | "setSourcePlaybackScope"
    | "setStandaloneWorkspace"
    | "setSubtitleStyle"
    | "setUseIntroTimelinePreview"
    | "sourcePlaybackScope"
    | "standaloneDraft"
    | "subtitleStyle"
    | "visualSrtPolicy"
  > &
    Pick<FromCuePersistence, "persistCueList" | "save">,
) {
  const confirm = useConfirm();
  const {
    busy,
    cues,
    localDirty,
    persistCueList,
    projectAiCheckEnabled,
    save,
    savedDraftToken,
    scope,
    selected,
    selectedScopes,
    setAnalysisVideo,
    setBusy,
    setCursor,
    setError,
    setExporting,
    setNotice,
    setSavedDraftToken,
    setScope,
    setSelectedId,
    setSourcePlaybackScope,
    setStandaloneWorkspace,
    setSubtitleStyle,
    setUseIntroTimelinePreview,
    sourcePlaybackScope,
    standaloneDraft,
    subtitleStyle,
    visualSrtPolicy,
  } = ctx;
  const chooseAnalysisVideo = async () => {
    try {
      const selected = await window.sourceApp.chooseSubtitleAnalysisVideo?.();
      if (selected) setAnalysisVideo(selected);
    } catch (selectionError) {
      setError(selectionError instanceof Error ? selectionError.message : String(selectionError));
    }
  };

  const prepareProjectAiCheck = async () => {
    if (standaloneDraft.dirty || standaloneDraft.busy) {
      setError("請先儲存目前的獨立字幕草稿，再開始新的字幕工作。");
      return;
    }
    if (!projectAiCheckEnabled || !window.sourceApp.prepareProjectSubtitleAiCheck) return;
    if (localDirty && !(await save())) return;
    setBusy(true);
    setError(undefined);
    try {
      const workspace = await window.sourceApp.prepareProjectSubtitleAiCheck();
      setStandaloneWorkspace(workspace);
      setNotice("已用目前 projectId 的成功輸出建立 AI 逐筆檢查工作區；所有建議仍需人工保留、套用、編輯或略過。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const importStandaloneSrtReview = async () => {
    if (standaloneDraft.dirty || standaloneDraft.busy) {
      setError("請先儲存目前的獨立字幕草稿，再開始新的字幕工作。");
      return;
    }
    if (!window.sourceApp.importStandaloneSubtitleWorkspaceFromSrt) return;
    setBusy(true);
    setError(undefined);
    try {
      const workspace = await window.sourceApp.importStandaloneSubtitleWorkspaceFromSrt();
      if (workspace) {
        setStandaloneWorkspace(workspace);
        setNotice("已將既有 SRT 複製到所選影片的獨立 AI draft 工作區；來源 SRT 與目前專案字幕都不會被修改。");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const updateScope = (key: keyof SubtitleGenerationScope, checked: boolean) => {
    const next = { ...scope, [key]: checked };
    if (!next.intro && !next.main) {
      setError("片頭與正片至少需要勾選一項。");
      return;
    }
    setError(undefined);
    setScope(next);
    if (!next.main) setSourcePlaybackScope("INTRO");
    else if (!next.intro && sourcePlaybackScope === "INTRO") setSourcePlaybackScope("MAIN");
    if (!next.intro) setUseIntroTimelinePreview(false);
    void window.sourceApp
      .updateUserPreferences({ subtitleGenerationScope: next })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  const saveStyle = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const saved = await window.sourceApp.updateUserPreferences({ subtitlePreviewStyle: subtitleStyle });
      setSubtitleStyle(saved.subtitlePreviewStyle);
      setNotice("字幕位置、大小、顏色、陰影、外框與選填的批次行寬已保存為下次預設。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const exportFile = async () => {
    if (selectedScopes.length !== 1 || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      // SRT has one time axis. Only persist immediately before an accepted export,
      // not when the user cancels the native dialog.
      const output = await window.sourceApp.chooseSubtitleOutput(fileName(selectedScopes));
      if (!output) return;
      if (!(await persistCueList(cues, "目前字幕修改已保存。", true))) return;
      setExporting(true);
      const result = await window.sourceApp.exportSubtitles(output.token, selectedScopes);
      setNotice(`已匯出 ${result.cueCount} 筆已確認 UTF-8 SRT：${result.outputPath}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
      setExporting(false);
    }
  };

  const saveAiDraftFile = async () => {
    if (
      selectedScopes.length !== 1 ||
      busy ||
      !window.sourceApp.saveSubtitleAiDraft ||
      !window.sourceApp.promoteSubtitleAiDraft
    )
      return;
    setBusy(true);
    setError(undefined);
    try {
      const output = await window.sourceApp.chooseSubtitleOutput(fileName(selectedScopes));
      if (!output) return;
      // The main process writes its persisted cue list, not React's working copy.
      if (!(await persistCueList(cues, "目前字幕修改已保存。", true))) return;
      const saved = await window.sourceApp.saveSubtitleAiDraft(output.token, selectedScopes);
      setSavedDraftToken({ token: output.token, officialExists: saved.officialExists });
      setNotice(`已安全保存 ${saved.cueCount} 筆待確認字幕：${saved.draftPath}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const promoteSavedAiDraft = async () => {
    if (!savedDraftToken || !window.sourceApp.promoteSubtitleAiDraft) return;
    const message = savedDraftToken.officialExists
      ? "正式 SRT 已存在。繼續會先建立時間戳備份，再升級已逐筆確認的草稿。"
      : "將已逐筆確認的 AI 草稿升級為正式 SRT？";
    const proceed = await confirm({
      title: "升級為正式 SRT",
      message,
      confirmLabel: "升級為正式 SRT",
      cancelLabel: "先返回",
    });
    if (!proceed) return;
    setBusy(true);
    try {
      if (localDirty && !(await persistCueList(cues, "目前字幕修改已保存。", true))) return;
      const promoted = await window.sourceApp.promoteSubtitleAiDraft(
        savedDraftToken.token,
        visualSrtPolicy === "OVERWRITE" ? "OVERWRITE" : "BACKUP",
      );
      setSavedDraftToken(undefined);
      setNotice(
        `已升級為正式 SRT：${promoted.outputPath}${promoted.backupPath ? `；舊檔備份：${promoted.backupPath}` : ""}`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const importFile = async () => {
    if (localDirty) {
      setError("請先保存目前尚未確認的字幕修改，再匯入 SRT，避免覆蓋人工內容。");
      return;
    }
    if (selectedScopes.length !== 1) {
      setError("SRT 只有單一時間軸；請僅選擇片頭或正片後匯入。");
      return;
    }
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      if (
        cues.length &&
        !(await confirm({
          title: "匯入 SRT",
          message: "匯入 SRT 會加入所選字幕範圍並保留另一範圍；來源 SRT 不會被修改。",
          confirmLabel: "繼續匯入",
          cancelLabel: "先返回",
        }))
      )
        return;
      const result = await window.sourceApp.chooseSubtitleInput();
      if (!result) return;
      const targetScope: SubtitleTimelineScope = scope.intro && !scope.main ? "INTRO" : "MAIN";
      const retained = cues.filter((cue) => cueScope(cue) !== targetScope);
      const imported = result.cues.map((cue) => ({ ...cue, timelineScope: targetScope }));
      const updated = await persistCueList([...retained, ...imported], "字幕已保存。", true);
      if (!updated) return;
      setSelectedId(imported[0]?.id);
      setCursor(imported[0]?.startMs ?? 0);
      setNotice(
        `已匯入 ${result.fileName} 的 ${imported.length} 筆字幕（${targetScope === "INTRO" ? "片頭" : "正片"}）；可逐項修改時間與文字。`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return {
    chooseAnalysisVideo,
    prepareProjectAiCheck,
    importStandaloneSrtReview,
    updateScope,
    saveStyle,
    exportFile,
    saveAiDraftFile,
    promoteSavedAiDraft,
    importFile,
  };
}
