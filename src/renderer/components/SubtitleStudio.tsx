import { StandaloneSubtitleReview } from "./StandaloneSubtitleReview";
import { phaseLabel, previewPhaseLabel } from "./subtitle-studio/helpers";
import { SharedIntroPreviewHistory } from "./SharedIntroPreviewHistory";
import { SubtitleToolbar } from "./subtitle-studio/SubtitleToolbar";
import { VisualAnalysisPanel } from "./subtitle-studio/VisualAnalysisPanel";
import { VisualPreflightPanel } from "./subtitle-studio/VisualPreflightPanel";
import { CueListPanel } from "./subtitle-studio/CueListPanel";
import { VideoStage } from "./subtitle-studio/VideoStage";
import { TimeScrubber } from "./subtitle-studio/TimeScrubber";
import { StylePanel } from "./subtitle-studio/StylePanel";
import { CueReviewEditor } from "./subtitle-studio/CueReviewEditor";
import { StudioFooter } from "./subtitle-studio/StudioFooter";
import { LineWidthDialog } from "./subtitle-studio/LineWidthDialog";
import { PositionDialog } from "./subtitle-studio/PositionDialog";
import { ForceReviewDialog } from "./subtitle-studio/ForceReviewDialog";
import { ClosePromptDialog } from "./subtitle-studio/ClosePromptDialog";
import { useSubtitleStudioModel } from "./subtitle-studio/useSubtitleStudioModel";
import type { SubtitleStudioProps } from "./subtitle-studio/types";

export function SubtitleStudio(props: SubtitleStudioProps) {
  const {
    activeOverlayCue,
    activeSourcePreview,
    add,
    advanceReview,
    aiRegenerationMode,
    allVisibleConfirmed,
    analysisVideo,
    applyLocalVisualCorrection,
    buildIntroPreview,
    buildingPreview,
    busy,
    canGenerate,
    canMergeNext,
    canMergePrevious,
    cancelConfirmation,
    chooseAnalysisVideo,
    closePrompt,
    confirmReviewAndAdvance,
    confirmSelected,
    continuePlaybackRef,
    controlVisualAnalysis,
    counts,
    cueListRef,
    cueRowRefs,
    cues,
    cursor,
    deduplicateFrames,
    deleteCueIds,
    deleteSelectedCue,
    deleteSelectedCues,
    detectSceneChanges,
    displayedDurationMs,
    editReviewCue,
    error,
    exportFile,
    exporting,
    forceReReview,
    forceReviewPrompt,
    generate,
    generating,
    handlePositionKeyDown,
    handleTimeUpdate,
    handoffSegmentIdRef,
    importFile,
    importStandaloneSrtReview,
    includeSpeechTranscription,
    introOpenAiCount,
    introPreview,
    isEditableVisualDraft,
    jumpToCue,
    jumpToProjectTime,
    leaveReview,
    lineWidthCueId,
    lineWidthDraft,
    localCorrectionText,
    localDirty,
    mergeVisualDraft,
    moveCueAndSave,
    navigationCueId,
    needsReview,
    nextVisualDraft,
    notice,
    nudgePositionAndSave,
    onProjectUpdated,
    openLineWidthEditor,
    openPositionEditor,
    overlappingIds,
    overlayStyle,
    patchCue,
    playbackRate,
    playbackScope,
    playbackSegments,
    positionCueId,
    positionNudgeRef,
    prepareProjectAiCheck,
    previewError,
    previewHistoryRevision,
    previewPlaying,
    previewProgress,
    previousVisualDraft,
    progress,
    project,
    projectAiCheckEnabled,
    promoteSavedAiDraft,
    regenerateSelectedVisualDrafts,
    requestClose,
    requestForceReReview,
    resetPositionAndSave,
    returnToCurrentCue,
    reviewQueueIds,
    reviewableVisibleCues,
    save,
    saveAiDraftFile,
    saveLineWidth,
    saveStyle,
    savedDraftToken,
    scope,
    scrubberMaximumMs,
    scrubberMinimumMs,
    selectCue,
    selected,
    selectedId,
    selectedIds,
    selectedScopes,
    selectedTextEditorRef,
    selectedTimelineDurationMs,
    setAiRegenerationMode,
    setClosePrompt,
    setDeduplicateFrames,
    setDetectSceneChanges,
    setError,
    setForceReviewPrompt,
    setIncludeSpeechTranscription,
    setLineWidthCueId,
    setLineWidthDraft,
    setLocalCorrectionText,
    setPlaybackRate,
    setPositionCueId,
    setPreviewError,
    setPreviewPlaying,
    setProjectAiCheckEnabled,
    setReviewQueueIds,
    setStandaloneDraft,
    setStandaloneWorkspace,
    setStatus,
    setSubtitleStyle,
    setTargetCueCount,
    setUseIntroTimelinePreview,
    setVisualDensity,
    setVisualDescription,
    setVisualDraftLanguage,
    setVisualIntervalSeconds,
    setVisualPreflight,
    setVisualProvider,
    setVisualSrtPolicy,
    setVisualTitle,
    sourceSelection,
    splitVisualDraft,
    standaloneDraft,
    standaloneDraftRef,
    standaloneWorkspace,
    startVisualAnalysis,
    subtitleStyle,
    targetCueCount,
    timelineDurationMs,
    toggleAllConfirmation,
    togglePlayback,
    updateScope,
    useIntroTimelinePreview,
    videoRef,
    visibleCues,
    visualDensity,
    visualDescription,
    visualDraftLanguage,
    visualIntervalSeconds,
    visualPreflight,
    visualProgress,
    visualProvider,
    visualSrtPolicy,
    visualTitle,
  } = useSubtitleStudioModel(props);

  return (
    <div className="modal-backdrop studio-backdrop" role="presentation">
      <section
        className="editor-modal subtitle-modal subtitle-review-modal"
        role="dialog"
        aria-modal="true"
        aria-label="AI 字幕審核與 SRT"
      >
        <header className="modal-header">
          <div>
            <span className="eyebrow">AI SUBTITLE REVIEW · 480P SYNC PREVIEW</span>
            <h2>片頭／正片畫面與故事字幕審核</h2>
            <p>
              AI 新字幕只會建立待確認草稿；確認後才可成為正式 SRT。素材換序或插入時會依目前{" "}
              {project.timelineTransitionSeconds} 秒疊化同步搬移字幕。
            </p>
          </div>
          <button
            className="icon-button"
            onClick={() => requestClose()}
            disabled={standaloneDraft.busy || busy}
            aria-label="關閉"
          >
            ×
          </button>
        </header>
        <div
          className="subtitle-review-body"
          role="region"
          aria-label="字幕審核內容，可使用 Page Up、Page Down、Home 與 End 捲動"
          tabIndex={0}
          onKeyDown={(event) => {
            if (!(event.key === "PageUp" || event.key === "PageDown" || event.key === "Home" || event.key === "End"))
              return;
            const target = event.target;
            if (target instanceof Element && target.matches("input, textarea, select, [contenteditable='true']"))
              return;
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
          {standaloneWorkspace && (
            <StandaloneSubtitleReview
              key={standaloneWorkspace.id}
              ref={standaloneDraftRef}
              onDraftStateChange={setStandaloneDraft}
              workspace={standaloneWorkspace}
              videoUrl={standaloneWorkspace.previewUrl}
              onUpdated={setStandaloneWorkspace}
              onProjectUpdated={onProjectUpdated}
              onError={setError}
            />
          )}
          {needsReview && (
            <div className="subtitle-global-warning" role="alert">
              ⚠ 片頭、正片順序或 IN／OUT 已改變；全部字幕時間需要重新複核。
            </div>
          )}
          {generating && (
            <div className="ai-analysis-progress" aria-live="polite">
              <span className="spinner" />
              <div>
                <strong>{phaseLabel(progress)}</strong>
                <small>{progress?.currentName ?? ""}</small>
                <progress max={Math.max(1, progress?.total ?? 1)} value={progress?.processed ?? 0} />
              </div>
              <span>
                {progress?.processed ?? 0} / {progress?.total ?? 0}
              </span>
              <button className="cancel-button" onClick={() => void window.sourceApp.cancelAiSubtitles()}>
                取消
              </button>
            </div>
          )}
          {buildingPreview && (
            <div className="subtitle-preview-progress" aria-live="polite">
              <span className="spinner" />
              <div>
                <strong>{previewPhaseLabel(previewProgress)}</strong>
                <progress max="100" value={previewProgress?.percent ?? 0} />
              </div>
              <span>{Math.round(previewProgress?.percent ?? 0)}%</span>
              <button className="cancel-button" onClick={() => void window.sourceApp.cancelSubtitleIntroPreview()}>
                取消代理
              </button>
            </div>
          )}
          {error && (
            <section className="subtitle-ai-failure" role="alert">
              <div>
                <strong>AI 字幕沒有產出</strong>
                <p>{error}</p>
                {error.includes("credit_balance_exhausted") || error.includes("沒有可用 API 額度") ? (
                  <small>
                    片頭代理成功只代表本機 MP4 已完成，不代表 OpenAI API 可用。新版會自動再試 Codex／ChatGPT
                    登入；若此處仍顯示錯誤，請依後半段訊息確認 Codex 是否已登入，或取消勾選語音分析後重試。
                  </small>
                ) : null}
              </div>
              <button className="settings-button" type="button" onClick={() => requestClose("settings")}>
                開啟 AI 帳號設定
              </button>
              <button className="secondary-button" type="button" onClick={() => setError(undefined)}>
                收起錯誤
              </button>
            </section>
          )}
          <SubtitleToolbar
            aiRegenerationMode={aiRegenerationMode}
            analysisVideo={analysisVideo}
            buildingPreview={buildingPreview}
            busy={busy}
            canGenerate={canGenerate}
            chooseAnalysisVideo={chooseAnalysisVideo}
            counts={counts}
            generate={generate}
            generating={generating}
            importFile={importFile}
            includeSpeechTranscription={includeSpeechTranscription}
            project={project}
            requestClose={requestClose}
            requestForceReReview={requestForceReReview}
            reviewableVisibleCues={reviewableVisibleCues}
            scope={scope}
            setAiRegenerationMode={setAiRegenerationMode}
            setIncludeSpeechTranscription={setIncludeSpeechTranscription}
            setTargetCueCount={setTargetCueCount}
            targetCueCount={targetCueCount}
            timelineDurationMs={timelineDurationMs}
            updateScope={updateScope}
          />
          <VisualAnalysisPanel
            analysisVideo={analysisVideo}
            busy={busy}
            canGenerate={canGenerate}
            controlVisualAnalysis={controlVisualAnalysis}
            deduplicateFrames={deduplicateFrames}
            detectSceneChanges={detectSceneChanges}
            generating={generating}
            importStandaloneSrtReview={importStandaloneSrtReview}
            prepareProjectAiCheck={prepareProjectAiCheck}
            projectAiCheckEnabled={projectAiCheckEnabled}
            setDeduplicateFrames={setDeduplicateFrames}
            setDetectSceneChanges={setDetectSceneChanges}
            setProjectAiCheckEnabled={setProjectAiCheckEnabled}
            setVisualDensity={setVisualDensity}
            setVisualDescription={setVisualDescription}
            setVisualDraftLanguage={setVisualDraftLanguage}
            setVisualIntervalSeconds={setVisualIntervalSeconds}
            setVisualProvider={setVisualProvider}
            setVisualSrtPolicy={setVisualSrtPolicy}
            setVisualTitle={setVisualTitle}
            standaloneWorkspace={standaloneWorkspace}
            startVisualAnalysis={startVisualAnalysis}
            visualDensity={visualDensity}
            visualDescription={visualDescription}
            visualDraftLanguage={visualDraftLanguage}
            visualIntervalSeconds={visualIntervalSeconds}
            visualProgress={visualProgress}
            visualProvider={visualProvider}
            visualSrtPolicy={visualSrtPolicy}
            visualTitle={visualTitle}
          />
          {visualPreflight && (
            <VisualPreflightPanel
              setVisualPreflight={setVisualPreflight}
              startVisualAnalysis={startVisualAnalysis}
              visualIntervalSeconds={visualIntervalSeconds}
              visualPreflight={visualPreflight}
            />
          )}
          {overlappingIds.size > 0 && (
            <div className="subtitle-overlap-warning" role="alert">
              ⚠ 有 {overlappingIds.size}{" "}
              筆新舊字幕時間重疊，兩筆都會顯示紅色外框。請調整開始／結束時間，紅框消失後再確認。
            </div>
          )}
          {reviewQueueIds.length > 0 && selected && reviewQueueIds.includes(selected.id) && (
            <section className="subtitle-guided-review" aria-label="逐筆 Proxy 字幕校對" aria-live="polite">
              <div>
                <span className="eyebrow">FORCED TIMELINE REVIEW</span>
                <strong>
                  第 {reviewQueueIds.indexOf(selected.id) + 1}／{reviewQueueIds.length} 筆：這個 Proxy
                  畫面、字幕文字與頭尾時間是否一致？
                </strong>
                <p>已先依目前片頭／正片主軸與疊化時間重新對位；按下確認後會立即保存，再進到下一筆。</p>
              </div>
              <nav>
                <button
                  className="confirm-cue"
                  type="button"
                  disabled={!activeSourcePreview || busy}
                  onClick={() => void confirmReviewAndAdvance()}
                >
                  ✓ 一致，確認、保存並下一筆
                </button>
                <button type="button" disabled={busy} onClick={editReviewCue}>
                  不一致，修改文字／時間
                </button>
                <button type="button" disabled={busy} onClick={advanceReview}>
                  暫時略過
                </button>
                <button className="secondary-button" type="button" onClick={() => setReviewQueueIds([])}>
                  結束逐筆校對
                </button>
              </nav>
            </section>
          )}
          {scope.intro && project.introSegments.length > 0 && (
            <div
              className={`subtitle-intro-ai-state ${introOpenAiCount ? "has-cloud-analysis" : "is-local-only"}`}
              role="status"
            >
              片頭共 {project.introSegments.length} 段，其中 {introOpenAiCount} 段曾完成 OpenAI 人物／事件／故事比對。
              {introOpenAiCount === 0
                ? "目前片頭挑選是本機畫面統計備援，不能視為 AI 連線成功。"
                : "字幕仍會重新依畫面與故事背景建立草稿。"}
            </div>
          )}
          <div className="subtitle-review-layout">
            <CueListPanel
              activeOverlayCue={activeOverlayCue}
              add={add}
              allVisibleConfirmed={allVisibleConfirmed}
              buildingPreview={buildingPreview}
              busy={busy}
              cancelConfirmation={cancelConfirmation}
              confirmSelected={confirmSelected}
              cueListRef={cueListRef}
              cueRowRefs={cueRowRefs}
              cursor={cursor}
              deleteCueIds={deleteCueIds}
              deleteSelectedCues={deleteSelectedCues}
              generating={generating}
              jumpToCue={jumpToCue}
              moveCueAndSave={moveCueAndSave}
              openLineWidthEditor={openLineWidthEditor}
              openPositionEditor={openPositionEditor}
              overlappingIds={overlappingIds}
              patchCue={patchCue}
              reviewableVisibleCues={reviewableVisibleCues}
              selectCue={selectCue}
              selectedId={selectedId}
              selectedIds={selectedIds}
              selectedTimelineDurationMs={selectedTimelineDurationMs}
              setStatus={setStatus}
              subtitleStyle={subtitleStyle}
              toggleAllConfirmation={toggleAllConfirmation}
              visibleCues={visibleCues}
            />
            <main className="subtitle-review-main">
              <VideoStage
                activeOverlayCue={activeOverlayCue}
                activeSourcePreview={activeSourcePreview}
                continuePlaybackRef={continuePlaybackRef}
                cursor={cursor}
                handleTimeUpdate={handleTimeUpdate}
                handoffSegmentIdRef={handoffSegmentIdRef}
                introPreview={introPreview}
                overlayStyle={overlayStyle}
                playbackRate={playbackRate}
                playbackSegments={playbackSegments}
                previewError={previewError}
                selected={selected}
                setPreviewPlaying={setPreviewPlaying}
                sourceSelection={sourceSelection}
                subtitleStyle={subtitleStyle}
                togglePlayback={togglePlayback}
                useIntroTimelinePreview={useIntroTimelinePreview}
                videoRef={videoRef}
              />
              <TimeScrubber
                activeOverlayCue={activeOverlayCue}
                activeSourcePreview={activeSourcePreview}
                buildIntroPreview={buildIntroPreview}
                buildingPreview={buildingPreview}
                cues={cues}
                cursor={cursor}
                displayedDurationMs={displayedDurationMs}
                generating={generating}
                introPreview={introPreview}
                jumpToCue={jumpToCue}
                jumpToProjectTime={jumpToProjectTime}
                navigationCueId={navigationCueId}
                playbackRate={playbackRate}
                playbackScope={playbackScope}
                previewPlaying={previewPlaying}
                project={project}
                returnToCurrentCue={returnToCurrentCue}
                scrubberMaximumMs={scrubberMaximumMs}
                scrubberMinimumMs={scrubberMinimumMs}
                setPlaybackRate={setPlaybackRate}
                setPreviewError={setPreviewError}
                setUseIntroTimelinePreview={setUseIntroTimelinePreview}
                togglePlayback={togglePlayback}
                useIntroTimelinePreview={useIntroTimelinePreview}
                videoRef={videoRef}
              />
              <StylePanel
                busy={busy}
                saveStyle={saveStyle}
                setSubtitleStyle={setSubtitleStyle}
                subtitleStyle={subtitleStyle}
              />
              {selected && (
                <CueReviewEditor
                  applyLocalVisualCorrection={applyLocalVisualCorrection}
                  buildingPreview={buildingPreview}
                  busy={busy}
                  canMergeNext={canMergeNext}
                  canMergePrevious={canMergePrevious}
                  confirmReviewAndAdvance={confirmReviewAndAdvance}
                  deleteSelectedCue={deleteSelectedCue}
                  generating={generating}
                  isEditableVisualDraft={isEditableVisualDraft}
                  localCorrectionText={localCorrectionText}
                  mergeVisualDraft={mergeVisualDraft}
                  nextVisualDraft={nextVisualDraft}
                  overlappingIds={overlappingIds}
                  patchCue={patchCue}
                  previousVisualDraft={previousVisualDraft}
                  regenerateSelectedVisualDrafts={regenerateSelectedVisualDrafts}
                  reviewQueueIds={reviewQueueIds}
                  selected={selected}
                  selectedTextEditorRef={selectedTextEditorRef}
                  selectedTimelineDurationMs={selectedTimelineDurationMs}
                  setLocalCorrectionText={setLocalCorrectionText}
                  setStatus={setStatus}
                  setVisualDraftLanguage={setVisualDraftLanguage}
                  splitVisualDraft={splitVisualDraft}
                  visualDraftLanguage={visualDraftLanguage}
                />
              )}
            </main>
          </div>
          <SharedIntroPreviewHistory
            refreshKey={previewHistoryRevision}
            title="片頭頁／字幕頁共用預覽"
            collapsible
            defaultCollapsed
          />
          {notice && (
            <div className="subtitle-result-notice" role="status">
              {notice}
            </div>
          )}
        </div>
        <StudioFooter
          buildingPreview={buildingPreview}
          busy={busy}
          counts={counts}
          exportFile={exportFile}
          exporting={exporting}
          generating={generating}
          localDirty={localDirty}
          promoteSavedAiDraft={promoteSavedAiDraft}
          save={save}
          saveAiDraftFile={saveAiDraftFile}
          savedDraftToken={savedDraftToken}
          selectedScopes={selectedScopes}
        />
        {lineWidthCueId && (
          <LineWidthDialog
            busy={busy}
            lineWidthDraft={lineWidthDraft}
            saveLineWidth={saveLineWidth}
            setLineWidthCueId={setLineWidthCueId}
            setLineWidthDraft={setLineWidthDraft}
          />
        )}
        {positionCueId && (
          <PositionDialog
            buildingPreview={buildingPreview}
            busy={busy}
            cues={cues}
            generating={generating}
            handlePositionKeyDown={handlePositionKeyDown}
            nudgePositionAndSave={nudgePositionAndSave}
            positionCueId={positionCueId}
            positionNudgeRef={positionNudgeRef}
            resetPositionAndSave={resetPositionAndSave}
            setPositionCueId={setPositionCueId}
            subtitleStyle={subtitleStyle}
            visibleCues={visibleCues}
          />
        )}
        {forceReviewPrompt && (
          <ForceReviewDialog busy={busy} forceReReview={forceReReview} setForceReviewPrompt={setForceReviewPrompt} />
        )}
        {closePrompt && (
          <ClosePromptDialog
            busy={busy}
            leaveReview={leaveReview}
            localDirty={localDirty}
            save={save}
            setClosePrompt={setClosePrompt}
            standaloneDraft={standaloneDraft}
            standaloneDraftRef={standaloneDraftRef}
          />
        )}
      </section>
    </div>
  );
}
