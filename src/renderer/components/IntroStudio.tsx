import { formatDuration } from "../format";
import { IconWarning } from "../ui/icons";
import { WorkspacePage } from "../workspace/WorkspacePage";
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
import { OutputActions, OutputNote } from "./intro-studio/OutputBar";
import { LengthBar } from "./intro-studio/LengthBar";
import { useIntroStudioModel } from "./intro-studio/useIntroStudioModel";
import type { IntroStudioProps } from "./intro-studio/types";

export function IntroStudio(props: IntroStudioProps) {
  const {
    activeColorPreset,
    addExistingAsset,
    advanceIntroPlayback,
    analysis,
    analysisAppliedAt,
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
    manualAddResult,
    manualAssetId,
    moreMenuSegmentId,
    moveSuggestion,
    writeFromControl,
    notice,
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

  const selectedIndex = selected ? suggestions.findIndex((item) => item.id === selected.id) : -1;
  return (
    <>
      <WorkspacePage
        className="intro-page"
        title="片頭"
        subtitle={
          analyzing
            ? "正在分析"
            : `${suggestions.length} 段 · ${formatDuration(totalDurationMs)} / 上限 ${formatDuration(effectiveTargetDurationMs)}`
        }
        actions={
          <>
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
            {!analyzing && (
              <OutputActions
                busy={busy}
                introLimitExceeded={introLimitExceeded}
                parsedTargetDurationMs={parsedTargetDurationMs}
                setShowOutput={setShowOutput}
                setShowShorts={setShowShorts}
                suggestions={suggestions}
              />
            )}
          </>
        }
        aside={
          analyzing ? undefined : (
            <div className="intro-aside" inert={busy}>
              <section className="intro-preview-panel" aria-label="片頭預覽">
                <header className="intro-panel-title">
                  <h2>預覽</h2>
                  {selected && (
                    <small>
                      片段 {selectedIndex + 1} / {suggestions.length} · {selected.fileName}
                    </small>
                  )}
                </header>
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
              </section>
              <ColorSettingsPanel
                busy={busy}
                introThumbnails={introThumbnails}
                project={project}
                saveColorSettings={saveColorSettings}
                suggestions={suggestions}
              />
              <SharedIntroPreviewHistory refreshKey={previewHistoryRevision} title="字幕頁／片頭頁共用預覽" />
            </div>
          )
        }
        asideLabel="片頭預覽與色彩"
        asideDivider={{ id: "intro", label: "調整片段清單與預覽的寬度" }}
      >
        {analysis?.cloudFallbackReason && (
          <div className="intro-callout is-warning" role="status">
            <IconWarning size={20} />
            <div>
              <strong>OpenAI 未完成</strong>
              <p>{analysis.cloudFallbackReason}</p>
              <small>本次改用本機畫面統計備援挑選，不等於已連上 ChatGPT／OpenAI；所有結果仍需人工確認。</small>
            </div>
          </div>
        )}
        {project.introAnalysisResult && project.introAnalysisResult.generatedAt !== analysisAppliedAt && !analyzing && (
          <div className="intro-callout" role="status">
            <div>
              <strong>有背景完成的片頭分析</strong>
              <p>
                最近完成於 {new Date(project.introAnalysisResult.generatedAt).toLocaleString("zh-TW")}
                ；離開本頁期間的結果已保存，尚未自動覆蓋你目前的片頭順序。
              </p>
            </div>
            <button
              className="btn btn--secondary btn--md"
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
        {analyzing ? (
          <AnalysisState cancelling={cancelling} progress={progress} setCancelling={setCancelling} videos={videos} />
        ) : (
          <div className="intro-main" inert={busy}>
            <section className="intro-segments" aria-label="片頭片段">
              <header className="intro-panel-title">
                <h2>片頭片段</h2>
                {suggestions.length > 1 && <small>拖曳 ⠿ 調整順位，放開後自動保存；也可用「更多」精確調整。</small>}
              </header>
              <GenerationBrief
                baseAssetId={baseAssetId}
                busy={busy}
                introPrompt={introPrompt}
                saveIntroDirection={saveIntroDirection}
                setBaseAssetId={setBaseAssetId}
                setIntroPrompt={setIntroPrompt}
                videos={videos}
              />
              {!suggestions.length && (
                <div className="intro-empty-setup">
                  <strong>先設定目標時間，再開始分析</strong>
                  <p>
                    預設 1:30，至少 0:03、沒有 3 分鐘硬上限；超過 3 分鐘時只會顯示紅色警示。也可不執行
                    AI，直接手動加入素材。
                  </p>
                </div>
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
                writeFromControl={writeFromControl}
                onOpenMaterialAnalysis={onOpenMaterialAnalysis}
                outputSegmentMaxMs={outputSegmentMaxMs}
                persistSuggestionRange={persistSuggestionRange}
                project={project}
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
              <ManualAddPanel
                addExistingAsset={addExistingAsset}
                assets={assets}
                busy={busy}
                chooseIntroFiles={chooseIntroFiles}
                importing={importing}
                manualAddResult={manualAddResult}
                manualAssetId={manualAssetId}
                setManualAssetId={setManualAssetId}
              />
              <LengthBar
                effectiveTargetDurationMs={effectiveTargetDurationMs}
                introDurationWarning={introDurationWarning}
                introThumbnails={introThumbnails}
                suggestions={suggestions}
                totalDurationMs={totalDurationMs}
              />
              {project.recentIntroRemovals.length > 0 && (
                <RecentRemovals busy={busy} project={project} restoreSuggestion={restoreSuggestion} />
              )}
            </section>
            <OutputNote
              effectiveTargetDurationMs={effectiveTargetDurationMs}
              hasInvalidSegmentDuration={hasInvalidSegmentDuration}
              introDurationWarning={introDurationWarning}
              introLimitExceeded={introLimitExceeded}
              outputSegmentMaxMs={outputSegmentMaxMs}
              outputTotalDurationMs={outputTotalDurationMs}
              suggestions={suggestions}
              warningSuggestions={warningSuggestions}
            />
          </div>
        )}
      </WorkspacePage>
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
          onProjectUpdated={(updated) => applyProject(updated)}
          onClose={() => setShowShorts(false)}
        />
      )}
    </>
  );
}
