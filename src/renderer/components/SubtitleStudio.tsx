import { useEffect, useState } from "react";
import { StandaloneSubtitleReview } from "./StandaloneSubtitleReview";
import { phaseLabel, previewPhaseLabel } from "./subtitle-studio/helpers";
import { SharedIntroPreviewHistory } from "./SharedIntroPreviewHistory";
import { AiDrawer } from "./subtitle-studio/AiDrawer";
import { CueListPanel } from "./subtitle-studio/CueListPanel";
import { CueTimeline } from "./subtitle-studio/CueTimeline";
import { SubtitleContextBar } from "./subtitle-studio/SubtitleContextBar";
import { VideoStage } from "./subtitle-studio/VideoStage";
import { TimeScrubber } from "./subtitle-studio/TimeScrubber";
import { VisualPreflightPanel } from "./subtitle-studio/VisualPreflightPanel";
import { StudioFooter } from "./subtitle-studio/StudioFooter";
import { LineWidthDialog } from "./subtitle-studio/LineWidthDialog";
import { PositionDialog } from "./subtitle-studio/PositionDialog";
import { ForceReviewDialog } from "./subtitle-studio/ForceReviewDialog";
import { useSubtitleStudioModel } from "./subtitle-studio/useSubtitleStudioModel";
import type { SubtitleStudioProps } from "./subtitle-studio/types";
import { IconClose, IconRefresh, IconSparkles, IconUpload, IconWarning } from "../ui/icons";
import { useConfirm } from "../ui/ConfirmProvider";
import { useWorkspaceLeaveGuard } from "../workspace/leave-guard";
import { ColumnDivider } from "../ui/ColumnDivider";
import { WorkspacePage } from "../workspace/WorkspacePage";

/** 04 字幕審核 page: cue list | viewer | timeline, with the AI / 畫面分析 settings in a drawer (closed by default). */
export function SubtitleStudio(props: SubtitleStudioProps) {
  const m = useSubtitleStudioModel(props);
  const confirm = useConfirm();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { busy, buildingPreview, generating, project, standaloneDraft } = m;
  const unsaved = m.localDirty || standaloneDraft.dirty;

  // Switching step / undo / project change: unsaved cue edits are only dropped after the user agrees.
  useWorkspaceLeaveGuard(() => {
    if (busy || standaloneDraft.busy) return false;
    if (!unsaved) return true;
    return confirm({
      title: "字幕有未保存修改",
      message: "繼續（切換步驟、復原／重做或更換專案）會放棄本次未保存的字幕修改。請先按「保存未確認修改」可保留。",
      confirmLabel: "放棄並繼續",
      cancelLabel: "返回編輯",
      tone: "danger",
    });
  });

  // Save confirmations are transient: they fade out instead of holding a row of the page.
  useEffect(() => {
    if (!m.notice) return;
    const timer = window.setTimeout(() => m.setNotice(undefined), 6_000);
    return () => window.clearTimeout(timer);
  }, [m.notice]);

  // Esc closes the drawer (never the page).
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest("[role=dialog], [role=alertdialog]")) return;
      event.preventDefault();
      setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const drawer = (
    <>
      <header className="subtitle-ai-drawer__header">
        <h2>
          <IconSparkles />
          AI 設定
        </h2>
        <button
          type="button"
          className="btn btn--quiet btn--sm btn--icon"
          aria-label="收合 AI 設定"
          title="收合 AI 設定"
          onClick={() => setDrawerOpen(false)}
        >
          <IconClose />
        </button>
      </header>
      <AiDrawer
        {...m}
        analysisVideo={m.analysisVideo}
        standaloneWorkspace={m.standaloneWorkspace}
        onOpenAiSettings={props.onOpenAiSettings}
      />
      <SharedIntroPreviewHistory
        refreshKey={m.previewHistoryRevision}
        title="片頭頁／字幕頁共用預覽"
        collapsible
        defaultCollapsed
      />
    </>
  );

  return (
    <WorkspacePage
      className="subtitle-page"
      title="字幕審核"
      subtitle={
        <SubtitleContextBar
          analysisVideo={m.analysisVideo}
          busy={busy}
          chooseAnalysisVideo={m.chooseAnalysisVideo}
          generating={generating}
          project={project}
          scope={m.scope}
          timelineDurationMs={m.timelineDurationMs}
          updateScope={m.updateScope}
        />
      }
      actions={
        <>
          {unsaved ? (
            <span className="subtitle-save-state is-dirty" role="status">
              未保存
            </span>
          ) : (
            m.notice && (
              <span className="subtitle-save-state" role="status" title={m.notice}>
                {m.notice}
              </span>
            )
          )}
          <button
            type="button"
            className="btn btn--secondary btn--md"
            disabled={generating || busy}
            onClick={() => void m.importFile()}
          >
            <IconUpload />
            匯入 SRT
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--md"
            disabled={generating || buildingPreview || busy || !m.reviewableVisibleCues.length}
            onClick={m.requestForceReReview}
          >
            <IconRefresh />
            強制重新校對
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--md"
            aria-expanded={drawerOpen}
            aria-controls="subtitle-ai-drawer"
            onClick={() => setDrawerOpen((open) => !open)}
          >
            <IconSparkles />
            AI 設定
          </button>
        </>
      }
      aside={drawerOpen ? <div id="subtitle-ai-drawer">{drawer}</div> : undefined}
      asideLabel="AI 設定"
      asideDivider={{ id: "subtitle-ai", label: "調整字幕與 AI 設定的寬度" }}
    >
      <div
        className={`subtitle-page__stack${m.standaloneWorkspace ? " has-standalone" : ""}`}
        role="region"
        aria-label="字幕審核內容，可使用 Page Up、Page Down、Home 與 End 捲動"
        tabIndex={0}
        onKeyDown={(event) => {
          if (!(event.key === "PageUp" || event.key === "PageDown" || event.key === "Home" || event.key === "End"))
            return;
          const target = event.target;
          if (target instanceof Element && target.matches("input, textarea, select, [contenteditable='true']")) return;
          event.preventDefault();
          const body = event.currentTarget;
          const top =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? body.scrollHeight
                : body.scrollTop + (event.key === "PageUp" ? -1 : 1) * Math.max(120, body.clientHeight * 0.8);
          body.scrollTo({ top, behavior: "smooth" });
        }}
      >
        {m.standaloneWorkspace && (
          <StandaloneSubtitleReview
            key={m.standaloneWorkspace.id}
            ref={m.standaloneDraftRef}
            onDraftStateChange={m.setStandaloneDraft}
            workspace={m.standaloneWorkspace}
            videoUrl={m.standaloneWorkspace.previewUrl}
            onUpdated={m.setStandaloneWorkspace}
            onProjectUpdated={m.onProjectUpdated}
            onError={m.setError}
          />
        )}
        {m.needsReview && (
          <div className="subtitle-global-warning" role="alert">
            <IconWarning />
            片頭、正片順序或 IN／OUT 已改變；全部字幕時間需要重新複核。
          </div>
        )}
        {generating && (
          <div className="ai-analysis-progress" aria-live="polite">
            <span className="spinner" />
            <div>
              <strong>{phaseLabel(m.progress)}</strong>
              <small>{m.progress?.currentName ?? ""}</small>
              <progress max={Math.max(1, m.progress?.total ?? 1)} value={m.progress?.processed ?? 0} />
            </div>
            <span>
              {m.progress?.processed ?? 0} / {m.progress?.total ?? 0}
            </span>
            <button
              type="button"
              className="btn btn--danger btn--sm"
              onClick={() => void window.sourceApp.cancelAiSubtitles()}
            >
              取消
            </button>
          </div>
        )}
        {buildingPreview && (
          <div className="subtitle-preview-progress" aria-live="polite">
            <span className="spinner" />
            <div>
              <strong>{previewPhaseLabel(m.previewProgress)}</strong>
              <progress max="100" value={m.previewProgress?.percent ?? 0} />
            </div>
            <span>{Math.round(m.previewProgress?.percent ?? 0)}%</span>
            <button
              type="button"
              className="btn btn--danger btn--sm"
              onClick={() => void window.sourceApp.cancelSubtitleIntroPreview()}
            >
              取消代理
            </button>
          </div>
        )}
        {m.error && (
          <section className="subtitle-ai-failure" role="alert">
            <div>
              <strong>AI 字幕沒有產出</strong>
              <p>{m.error}</p>
              {m.error.includes("credit_balance_exhausted") || m.error.includes("沒有可用 API 額度") ? (
                <small>
                  片頭代理成功只代表本機 MP4 已完成，不代表 OpenAI API 可用。新版會自動再試 Codex／ChatGPT
                  登入；若此處仍顯示錯誤，請依後半段訊息確認 Codex 是否已登入，或取消勾選語音分析後重試。
                </small>
              ) : null}
            </div>
            <button type="button" className="btn btn--secondary btn--sm" onClick={props.onOpenAiSettings}>
              開啟 AI 帳號設定
            </button>
            <button type="button" className="btn btn--quiet btn--sm" onClick={() => m.setError(undefined)}>
              收起錯誤
            </button>
          </section>
        )}
        {m.visualPreflight && (
          <VisualPreflightPanel
            setVisualPreflight={m.setVisualPreflight}
            startVisualAnalysis={m.startVisualAnalysis}
            visualIntervalSeconds={m.visualIntervalSeconds}
            visualPreflight={m.visualPreflight}
          />
        )}
        {m.overlappingIds.size > 0 && (
          <div className="subtitle-overlap-warning" role="alert">
            <IconWarning />有 {m.overlappingIds.size}{" "}
            筆新舊字幕時間重疊，兩筆都會顯示紅色外框。請調整開始／結束時間，紅框消失後再確認。
          </div>
        )}
        {m.reviewQueueIds.length > 0 && m.selected && m.reviewQueueIds.includes(m.selected.id) && (
          <section className="subtitle-guided-review" aria-label="逐筆 Proxy 字幕校對" aria-live="polite">
            <div>
              <strong>
                第 {m.reviewQueueIds.indexOf(m.selected.id) + 1}／{m.reviewQueueIds.length} 筆：這個 Proxy
                畫面、字幕文字與頭尾時間是否一致？
              </strong>
              <p>已先依目前片頭／正片主軸與疊化時間重新對位；按下確認後會立即保存，再進到下一筆。</p>
            </div>
            <nav>
              <button
                className="btn btn--secondary btn--sm confirm-cue"
                type="button"
                disabled={!m.activeSourcePreview || busy}
                onClick={() => void m.confirmReviewAndAdvance()}
              >
                一致，確認、保存並下一筆
              </button>
              <button className="btn btn--secondary btn--sm" type="button" disabled={busy} onClick={m.editReviewCue}>
                不一致，修改文字／時間
              </button>
              <button className="btn btn--quiet btn--sm" type="button" disabled={busy} onClick={m.advanceReview}>
                暫時略過
              </button>
              <button className="btn btn--quiet btn--sm" type="button" onClick={() => m.setReviewQueueIds([])}>
                結束逐筆校對
              </button>
            </nav>
          </section>
        )}
        {m.scope.intro && project.introSegments.length > 0 && (
          <div
            className={`subtitle-intro-ai-state ${m.introOpenAiCount ? "has-cloud-analysis" : "is-local-only"}`}
            role="status"
          >
            片頭共 {project.introSegments.length} 段，其中 {m.introOpenAiCount} 段曾完成 OpenAI 人物／事件／故事比對。
            {m.introOpenAiCount === 0
              ? "目前片頭挑選是本機畫面統計備援，不能視為 AI 連線成功。"
              : "字幕仍會重新依畫面與故事背景建立草稿。"}
          </div>
        )}
        <div className="subtitle-review-layout">
          <CueListPanel {...m} />
          <ColumnDivider id="subtitle" label="調整字幕清單與預覽的寬度" />
          <main className="subtitle-review-main">
            <VideoStage
              activeOverlayCue={m.activeOverlayCue}
              activeSourcePreview={m.activeSourcePreview}
              continuePlaybackRef={m.continuePlaybackRef}
              cursor={m.cursor}
              handleTimeUpdate={m.handleTimeUpdate}
              handoffSegmentIdRef={m.handoffSegmentIdRef}
              introPreview={m.introPreview}
              overlayStyle={m.overlayStyle}
              playbackRate={m.playbackRate}
              playbackSegments={m.playbackSegments}
              previewError={m.previewError}
              selected={m.selected}
              setPreviewPlaying={m.setPreviewPlaying}
              sourceSelection={m.sourceSelection}
              subtitleStyle={m.subtitleStyle}
              togglePlayback={m.togglePlayback}
              useIntroTimelinePreview={m.useIntroTimelinePreview}
              videoRef={m.videoRef}
            />
            <TimeScrubber {...m} />
          </main>
        </div>
        <CueTimeline {...m} />
        <StudioFooter
          buildingPreview={buildingPreview}
          busy={busy}
          counts={m.counts}
          exportFile={m.exportFile}
          exporting={m.exporting}
          generating={generating}
          localDirty={m.localDirty}
          promoteSavedAiDraft={m.promoteSavedAiDraft}
          save={m.save}
          saveAiDraftFile={m.saveAiDraftFile}
          savedDraftToken={m.savedDraftToken}
          selectedScopes={m.selectedScopes}
        />
      </div>
      {m.lineWidthCueId && (
        <LineWidthDialog
          busy={busy}
          lineWidthDraft={m.lineWidthDraft}
          saveLineWidth={m.saveLineWidth}
          setLineWidthCueId={m.setLineWidthCueId}
          setLineWidthDraft={m.setLineWidthDraft}
        />
      )}
      {m.positionCueId && (
        <PositionDialog
          buildingPreview={buildingPreview}
          busy={busy}
          cues={m.cues}
          generating={generating}
          handlePositionKeyDown={m.handlePositionKeyDown}
          nudgePositionAndSave={m.nudgePositionAndSave}
          positionCueId={m.positionCueId}
          positionNudgeRef={m.positionNudgeRef}
          resetPositionAndSave={m.resetPositionAndSave}
          setPositionCueId={m.setPositionCueId}
          subtitleStyle={m.subtitleStyle}
          visibleCues={m.visibleCues}
        />
      )}
      {m.forceReviewPrompt && (
        <ForceReviewDialog busy={busy} forceReReview={m.forceReReview} setForceReviewPrompt={m.setForceReviewPrompt} />
      )}
    </WorkspacePage>
  );
}
