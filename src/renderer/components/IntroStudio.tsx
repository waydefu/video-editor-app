import { formatDuration } from "../format";
import { Modal } from "../ui/Modal";
import { SharedIntroPreviewHistory } from "./SharedIntroPreviewHistory";
import { ConcatRenderModal } from "./ConcatRenderModal";
import { ShortsStudio } from "./ShortsStudio";
import type { ProjectManifest } from "../../shared/domain";
import { IntroHeader } from "./intro-studio/IntroHeader";
import { AnalysisState } from "./intro-studio/AnalysisState";
import { GenerationBrief } from "./intro-studio/GenerationBrief";
import { ManualAddPanel } from "./intro-studio/ManualAddPanel";
import { ColorSettingsPanel } from "./intro-studio/ColorSettingsPanel";
import { SegmentList } from "./intro-studio/SegmentList";
import { RecentRemovals } from "./intro-studio/RecentRemovals";
import { PreviewStage } from "./intro-studio/PreviewStage";
import { PreviewControls } from "./intro-studio/PreviewControls";
import { BgmPreviewPanel } from "./intro-studio/BgmPreviewPanel";
import { SelectedClipMeta } from "./intro-studio/SelectedClipMeta";
import { OutputBar } from "./intro-studio/OutputBar";
import { useIntroStudioModel } from "./intro-studio/useIntroStudioModel";
import type { IntroStudioProps } from "./intro-studio/types";

export function IntroStudio(props: IntroStudioProps) {
  const {
    activeColorPreset,
    addExistingAsset,
    advanceIntroPlayback,
    analysis,
    analysisAppliedAt,
    analysisMode,
    analyzing,
    applyDurationPlan,
    applyProject,
    applyRecentAnalysis,
    assetById,
    assets,
    baseAssetId,
    beginSuggestionDrag,
    bgmPreview,
    bgmPreviewProgress,
    bgmPreviewRef,
    buildBgmSynchronizedPreview,
    buildingBgmPreview,
    busy,
    cancelling,
    changeSegmentSeconds,
    chooseIntroFiles,
    cloudAnalyzedCount,
    confirmedIntroSubtitleCount,
    dragSuggestionOver,
    dragTargetSuggestionId,
    draggingSuggestionId,
    effectiveTargetDurationMs,
    error,
    expandedSegmentId,
    finishSuggestionDrag,
    hasInvalidSegmentDuration,
    importing,
    includeBgmPreview,
    insertionAudioByInstance,
    insertionBgmRef,
    insertionSfxRef,
    introDurationWarning,
    introLimitExceeded,
    introPrompt,
    introSubtitlesNeedReview,
    introThumbnails,
    keepWithinSelected,
    loopMode,
    manualAssetId,
    moreMenuSegmentId,
    moveSuggestion,
    mutateProject,
    notice,
    onClose,
    onOpenMaterialAnalysis,
    outputSegmentMaxMs,
    outputTotalDurationMs,
    parsedTargetDurationMs,
    persistSuggestionRange,
    preview,
    previewCurrentMs,
    previewError,
    previewHistoryRevision,
    previewPlaying,
    progress,
    project,
    projectRef,
    proxyFallbackSegmentId,
    registerThumbnailNode,
    reloadIntroThumbnail,
    removeSuggestion,
    restoreSuggestion,
    runAnalysis,
    saveColorSettings,
    saveIntroDirection,
    segmentMaxSecondsText,
    selected,
    selectedActiveZoom,
    selectedAsset,
    selectedDisplayHeight,
    selectedDisplayWidth,
    selectedId,
    selectedInsertionAudio,
    selectedInsertionBgm,
    setBaseAssetId,
    setCancelling,
    setExpandedSegmentId,
    setImageLoopCycle,
    setIntroPrompt,
    setLoopMode,
    setManualAssetId,
    setMoreMenuSegmentId,
    setPreview,
    setPreviewCurrentMs,
    setPreviewError,
    setPreviewPlaying,
    setPreviewRetry,
    setProxyFallbackSegmentId,
    setSegmentMaxSecondsText,
    setSelectedId,
    setShowOutput,
    setShowShorts,
    setTargetDurationText,
    setThumbnailErrors,
    showOutput,
    showShorts,
    suggestions,
    targetDurationText,
    thumbnailErrors,
    toggleIntroPlayback,
    totalDurationMs,
    updateSuggestion,
    videoRef,
    videos,
    warningSuggestions,
  } = useIntroStudioModel(props);

  return (
    <>
      <Modal
        size="sheet"
        className="intro-sheet"
        bodyClassName="ui-modal__body--flush intro-sheet-body"
        ariaLabel="AI 精彩片頭建議"
        title="AI 精彩片頭建議"
        subtitle="本機先挑候選；只有顯示「OpenAI 人物／事件／故事比對」才代表雲端 AI 成功。"
        onClose={onClose}
        closeDisabled={busy}
        footer={
          analyzing ? undefined : (
            <OutputBar
              busy={busy}
              effectiveTargetDurationMs={effectiveTargetDurationMs}
              hasInvalidSegmentDuration={hasInvalidSegmentDuration}
              introDurationWarning={introDurationWarning}
              introLimitExceeded={introLimitExceeded}
              outputSegmentMaxMs={outputSegmentMaxMs}
              outputTotalDurationMs={outputTotalDurationMs}
              parsedTargetDurationMs={parsedTargetDurationMs}
              setShowOutput={setShowOutput}
              setShowShorts={setShowShorts}
              suggestions={suggestions}
              warningSuggestions={warningSuggestions}
            />
          )
        }
      >
        <IntroHeader
          analyzing={analyzing}
          applyDurationPlan={applyDurationPlan}
          busy={busy}
          loopMode={loopMode}
          runAnalysis={runAnalysis}
          segmentMaxSecondsText={segmentMaxSecondsText}
          setLoopMode={setLoopMode}
          setSegmentMaxSecondsText={setSegmentMaxSecondsText}
          setTargetDurationText={setTargetDurationText}
          suggestions={suggestions}
          targetDurationText={targetDurationText}
        />

        {analyzing ? (
          <AnalysisState cancelling={cancelling} progress={progress} setCancelling={setCancelling} videos={videos} />
        ) : (
          <div className="intro-studio-layout" inert={busy}>
            <aside className="intro-suggestions">
              <div className="intro-summary">
                <div>
                  <strong>{suggestions.length}</strong>
                  <span>片頭片段</span>
                </div>
                <div className={introDurationWarning ? "is-duration-warning" : ""}>
                  <strong>{formatDuration(totalDurationMs)}</strong>
                  <span>目前／上限 {formatDuration(effectiveTargetDurationMs)}</span>
                  {introDurationWarning && <small role="alert">已超過 3 分鐘，仍可繼續使用</small>}
                </div>
                <div className={analysisMode === "OPENAI_STORY_MATCH" ? "is-cloud" : "is-local"}>
                  <strong>{analysisMode === "OPENAI_STORY_MATCH" ? cloudAnalyzedCount : "本機"}</strong>
                  <span>{analysisMode === "OPENAI_STORY_MATCH" ? "OpenAI 語意比對" : "畫面統計備援"}</span>
                </div>
              </div>
              <GenerationBrief
                baseAssetId={baseAssetId}
                busy={busy}
                introPrompt={introPrompt}
                saveIntroDirection={saveIntroDirection}
                setBaseAssetId={setBaseAssetId}
                setIntroPrompt={setIntroPrompt}
                videos={videos}
              />
              <ManualAddPanel
                addExistingAsset={addExistingAsset}
                assets={assets}
                busy={busy}
                chooseIntroFiles={chooseIntroFiles}
                importing={importing}
                manualAssetId={manualAssetId}
                setManualAssetId={setManualAssetId}
              />
              <ColorSettingsPanel busy={busy} project={project} saveColorSettings={saveColorSettings} />
              {analysis?.cloudFallbackReason && (
                <div className="intro-analysis-note" role="status">
                  <strong>OpenAI 未完成</strong>
                  <br />
                  {analysis.cloudFallbackReason}
                </div>
              )}
              {project.introAnalysisResult &&
                project.introAnalysisResult.generatedAt !== analysisAppliedAt &&
                !analyzing && (
                  <div className="intro-analysis-note" role="status">
                    <strong>有背景完成的片頭分析</strong>
                    <br />
                    最近完成於 {new Date(project.introAnalysisResult.generatedAt).toLocaleString("zh-TW")}
                    ；關閉視窗期間的結果已保存，尚未自動覆蓋你目前的片頭順序。
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void applyRecentAnalysis(project.introAnalysisResult!)}
                    >
                      套用最近分析結果
                    </button>
                  </div>
                )}
              {notice && (
                <div className="notice success concat-error" role="status">
                  {notice}
                </div>
              )}
              {error && (
                <div className="notice error concat-error" role="alert">
                  {error}
                </div>
              )}
              {!suggestions.length && (
                <div className="intro-empty-setup">
                  <strong>先設定目標時間，再開始分析</strong>
                  <p>
                    預設 1:30，至少 0:03、沒有 3 分鐘硬上限；超過 3 分鐘時只會顯示紅色警示。也可不執行
                    AI，直接手動加入素材。
                  </p>
                </div>
              )}
              {suggestions.length > 1 && (
                <p className="intro-drag-help">
                  按住片段標題列的 ⠿，拖到想要的順位；放開後自動保存。上下按鈕仍可精確調整。
                </p>
              )}
              <SegmentList
                applyProject={applyProject}
                assetById={assetById}
                beginSuggestionDrag={beginSuggestionDrag}
                busy={busy}
                changeSegmentSeconds={changeSegmentSeconds}
                dragSuggestionOver={dragSuggestionOver}
                dragTargetSuggestionId={dragTargetSuggestionId}
                draggingSuggestionId={draggingSuggestionId}
                expandedSegmentId={expandedSegmentId}
                finishSuggestionDrag={finishSuggestionDrag}
                insertionAudioByInstance={insertionAudioByInstance}
                introThumbnails={introThumbnails}
                moreMenuSegmentId={moreMenuSegmentId}
                moveSuggestion={moveSuggestion}
                mutateProject={mutateProject}
                onOpenMaterialAnalysis={onOpenMaterialAnalysis}
                outputSegmentMaxMs={outputSegmentMaxMs}
                persistSuggestionRange={persistSuggestionRange}
                projectRef={projectRef}
                registerThumbnailNode={registerThumbnailNode}
                reloadIntroThumbnail={reloadIntroThumbnail}
                removeSuggestion={removeSuggestion}
                selectedId={selectedId}
                setExpandedSegmentId={setExpandedSegmentId}
                setMoreMenuSegmentId={setMoreMenuSegmentId}
                setSelectedId={setSelectedId}
                setThumbnailErrors={setThumbnailErrors}
                suggestions={suggestions}
                thumbnailErrors={thumbnailErrors}
                updateSuggestion={updateSuggestion}
              />
              {project.recentIntroRemovals.length > 0 && (
                <RecentRemovals busy={busy} project={project} restoreSuggestion={restoreSuggestion} />
              )}
            </aside>

            <main className="intro-preview-panel">
              <PreviewStage
                activeColorPreset={activeColorPreset}
                advanceIntroPlayback={advanceIntroPlayback}
                insertionBgmRef={insertionBgmRef}
                insertionSfxRef={insertionSfxRef}
                keepWithinSelected={keepWithinSelected}
                loopMode={loopMode}
                preview={preview}
                previewError={previewError}
                previewPlaying={previewPlaying}
                proxyFallbackSegmentId={proxyFallbackSegmentId}
                selected={selected}
                selectedActiveZoom={selectedActiveZoom}
                selectedAsset={selectedAsset}
                selectedDisplayHeight={selectedDisplayHeight}
                selectedDisplayWidth={selectedDisplayWidth}
                selectedInsertionAudio={selectedInsertionAudio}
                selectedInsertionBgm={selectedInsertionBgm}
                setImageLoopCycle={setImageLoopCycle}
                setPreview={setPreview}
                setPreviewCurrentMs={setPreviewCurrentMs}
                setPreviewError={setPreviewError}
                setPreviewPlaying={setPreviewPlaying}
                setPreviewRetry={setPreviewRetry}
                setProxyFallbackSegmentId={setProxyFallbackSegmentId}
                toggleIntroPlayback={toggleIntroPlayback}
                videoRef={videoRef}
              />
              {selected && selectedAsset && (
                <PreviewControls
                  loopMode={loopMode}
                  preview={preview}
                  previewCurrentMs={previewCurrentMs}
                  previewPlaying={previewPlaying}
                  selected={selected}
                  selectedAsset={selectedAsset}
                  setPreviewCurrentMs={setPreviewCurrentMs}
                  toggleIntroPlayback={toggleIntroPlayback}
                  videoRef={videoRef}
                />
              )}
              <BgmPreviewPanel
                bgmPreview={bgmPreview}
                bgmPreviewProgress={bgmPreviewProgress}
                bgmPreviewRef={bgmPreviewRef}
                buildBgmSynchronizedPreview={buildBgmSynchronizedPreview}
                buildingBgmPreview={buildingBgmPreview}
                includeBgmPreview={includeBgmPreview}
              />
              {selected && <SelectedClipMeta selected={selected} selectedAsset={selectedAsset} />}
              <SharedIntroPreviewHistory refreshKey={previewHistoryRevision} title="字幕頁／片頭頁共用預覽" />
              <p className="local-ai-disclaimer">
                「本機畫面統計備援」不等於已連上 ChatGPT/OpenAI。只有 OpenAI API project
                有可用額度且每段人物、事件、地點、語音比對成功時，才會標示為 OpenAI 語意比對；所有結果仍需人工確認。
              </p>
            </main>
          </div>
        )}
      </Modal>
      {showOutput && (
        <ConcatRenderModal
          project={projectRef.current}
          purpose="INTRO"
          assets={assets}
          introClips={suggestions}
          introSegmentMaxDurationMs={outputSegmentMaxMs}
          confirmedSubtitleCount={confirmedIntroSubtitleCount}
          subtitlesNeedReview={introSubtitlesNeedReview}
          projectName={project.name}
          onClose={() => setShowOutput(false)}
        />
      )}
      {showShorts && (
        <ShortsStudio
          project={{ ...project, introSegments: suggestions } as ProjectManifest}
          onProjectUpdated={() => undefined}
          onClose={() => setShowShorts(false)}
        />
      )}
    </>
  );
}
