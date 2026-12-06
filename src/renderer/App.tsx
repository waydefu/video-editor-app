import { useState } from "react";
import { useModalFocus } from "./modal-focus";
import { ConfirmProvider } from "./ui/ConfirmProvider";
import { ModalHost } from "./app/ModalHost";
import { RenderDiagnosticLogPanel } from "./components/RenderDiagnosticLogPanel";
import { ProjectHero } from "./app/ProjectHero";
import { AppFooter, PendingPlacementSection, RecentRemovalsSection, SubtitleReviewBanner } from "./app/SourcesSections";
import { SourcesToolbar } from "./app/SourcesToolbar";
import { BackgroundJobsBanner, ImportProgressBanner, NoticeArea, PowerActionBanner } from "./app/StatusBanners";
import { TopBar } from "./app/TopBar";
import { useAppCloseGuard } from "./app/useAppCloseGuard";
import { useAssetActions } from "./app/useAssetActions";
import { useBackgroundStatus } from "./app/useBackgroundStatus";
import { useGridInteractions } from "./app/useGridInteractions";
import { useImportFlow } from "./app/useImportFlow";
import { useProjectDerived } from "./app/useProjectDerived";
import { useProjectFiles } from "./app/useProjectFiles";
import { useProjectStore } from "./app/useProjectStore";
import { useProjectSync } from "./app/useProjectSync";
import { useProjectViews } from "./app/useProjectViews";
import { useSourceListControls } from "./app/useSourceListControls";
import { useUiPreferences } from "./app/useUiPreferences";
import { useUndoRedo } from "./app/useUndoRedo";
import { currentWorkspace, WORKSPACE_REGISTRY } from "./workspace/registry";
import { ConcatTimeline } from "./workspace/ConcatTimeline";
import { locateAssetCard } from "./workspace/locate-asset";
import { SourcesWorkspace } from "./workspace/sources/SourcesWorkspace";
import { WorkspaceHost } from "./workspace/WorkspaceHost";
import type { WorkspaceContext } from "./workspace/types";

/**
 * Composition root of the window: wires the state hooks in `./app` together
 * and lays out the presentational pieces. Behavior lives in the hooks, markup
 * in the components; this file only connects them.
 */
function AppShell() {
  useModalFocus();
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [selectedAssetId, setSelectedAssetId] = useState<string>();

  const store = useProjectStore();
  const { project, setProject, isCurrent } = store;
  const views = useProjectViews();
  const ui = useUiPreferences();
  const { backgroundJobs, powerActionStatus, renderInProgress } = useBackgroundStatus();
  const closeGuard = useAppCloseGuard();
  const list = useSourceListControls({ store, setError });
  const derived = useProjectDerived({
    project,
    renderDefaults: list.renderDefaults,
    showGridOutputTimes: ui.showGridOutputTimes,
    gridOutputIncludeIntro: ui.gridOutputIncludeIntro,
  });
  const imports = useImportFlow({ store, setNotice, setError, setPlacementQueue: views.setPlacementQueue });
  const files = useProjectFiles({
    store,
    closeProjectViews: views.closeProjectViews,
    confirmLeavePage: views.confirmLeavePage,
    setShowFileMenu: views.setShowFileMenu,
    resetImport: imports.resetImport,
    setNotice,
    setError,
  });
  const history = useUndoRedo({
    store,
    closeDialogs: views.closeDialogs,
    confirmLeavePage: views.confirmLeavePage,
    setNotice,
    setError,
  });
  const actions = useAssetActions({ store, views, setNotice, setError });
  const grid = useGridInteractions({
    store,
    viewMode: list.viewMode,
    sortedAssets: derived.sortedAssets,
    setSelectedAsset: views.setSelectedAsset,
    setExternalOpeningId: views.setExternalOpeningId,
    setNotice,
    setError,
  });
  const { appInfo } = useProjectSync({
    store,
    setNotice,
    setError,
    setViewMode: list.setViewMode,
    setRenderDefaults: list.setRenderDefaults,
    onProjectSwitched: () => {
      imports.resetImport();
      history.setHistoryBusy(false);
      actions.setRemoveBusy(false);
      setError(undefined);
      views.closeProjectViews();
      files.setLeaveAction(undefined);
      views.setShowFileMenu(false);
      closeGuard.setShowCloseConfirmation(false);
      grid.resetGridDrag();
    },
  });

  if (!project) {
    return (
      <main className="app-shell loading-shell">
        {error ? (
          <p className="notice error" role="alert">
            無法恢復來源專案：{error}
          </p>
        ) : (
          <>
            <span className="spinner" />
            <p>正在恢復來源專案…</p>
          </>
        )}
      </main>
    );
  }

  const { sortedAssets, mainClips } = derived;
  const heroProps = {
    project,
    totalBytes: derived.totalBytes,
    busy: imports.busy,
    onImport: (mode: "FILES" | "FOLDER") => void imports.runImport(mode),
    onCancelImport: () => void window.sourceApp.cancelImport(),
  };
  const restorableAssetId =
    views.lastRemovedMainId && project.excludedMainAssetIds.includes(views.lastRemovedMainId)
      ? views.lastRemovedMainId
      : undefined;

  const workspace: WorkspaceContext = {
    project,
    timelineDurationMs: derived.timelineDurationMs,
    sortedVideos: derived.sortedVideos,
    views,
    onProjectUpdated: setProject,
    close: views.closePage,
    openWorkspace: (id) => void views.openWorkspace(id),
  };
  // 01 素材 is the default home; a page replaces it, a legacy dialog opens over it.
  const showHome = WORKSPACE_REGISTRY[views.activeWorkspace].kind !== "page";

  return (
    <main className="app-shell">
      <PowerActionBanner status={powerActionStatus} />
      <TopBar
        fileMenu={{
          project,
          projectFilePath: store.projectFilePath,
          projectFileBusy: files.projectFileBusy,
          open: views.showFileMenu,
          onToggle: () => views.setShowFileMenu((value) => !value),
          onRequestLeave: files.requestLeaveProject,
          onSave: files.saveProjectFile,
        }}
        history={{
          canUndo: history.historyState.canUndo,
          canRedo: history.historyState.canRedo,
          busy: history.historyBusy,
          onRun: (direction) => void history.runHistory(direction),
        }}
        appVersion={appInfo?.version}
        uiZoom={ui.uiZoom}
        saveState={store.saveState}
        savedAt={store.savedAt}
        activeWorkspace={currentWorkspace(views.activeWorkspace, views)}
        hasMainClips={mainClips.length > 0}
        onOpenWorkspace={(id) => void views.openWorkspace(id)}
        onOpenConcatRender={() => {
          views.setConcatRenderPurpose("CONCAT");
          views.setShowConcatRender(true);
        }}
        onOpenDisplaySettings={() => views.setShowDisplaySettings(true)}
        onOpenAiSettings={() => views.setShowAiSettings(true)}
        onOpenYoutubeSettings={() => void views.openWorkspace("PUBLISH")}
        onOpenOutputHistory={() => void views.openWorkspace("OUTPUTS")}
        onOpenPlayerSettings={() => views.setShowPlayerSettings(true)}
        onOpenRemoteControl={() => views.setShowRemoteControl(true)}
      />

      {!showHome && <WorkspaceHost id={views.activeWorkspace} ctx={workspace} />}
      {showHome && (
        <div className={`app-content${project.sources.length > 0 ? " app-content--workspace" : ""}`}>
          <ImportProgressBanner busy={imports.busy} progress={imports.progress} />
          <BackgroundJobsBanner jobs={backgroundJobs} renderInProgress={renderInProgress} />
          <RenderDiagnosticLogPanel />
          <NoticeArea
            notice={notice}
            error={error}
            restorableAssetId={restorableAssetId}
            onRestore={(assetId) => void actions.restoreMainAsset(assetId)}
          />

          {project.sources.length === 0 ? (
            <ProjectHero {...heroProps} />
          ) : (
            <SourcesWorkspace
              project={project}
              assets={sortedAssets}
              viewMode={list.viewMode}
              selectedAssetId={selectedAssetId}
              onSelectedAssetChange={setSelectedAssetId}
              externalOpeningId={views.externalOpeningId}
              draggingAssetId={grid.draggingAssetId}
              dragTargetAssetId={grid.dragTargetAssetId}
              insertionDataByAsset={derived.insertionDataByAsset}
              outputRangesByAsset={derived.assetOutputRanges}
              gridOutputIncludeIntro={ui.gridOutputIncludeIntro}
              header={<ProjectHero {...heroProps} />}
              toolbar={
                <SourcesToolbar
                  sortMode={project.sortMode}
                  viewMode={list.viewMode}
                  hasAssets={sortedAssets.length > 0}
                  hasMainClips={mainClips.length > 0}
                  bgmTrackCount={project.bgmTracks.length}
                  subtitleCueCount={project.subtitleCues.length}
                  onSortChange={(sortMode) => void list.changeSort(sortMode)}
                  onViewModeChange={(mode) => void list.changeViewMode(mode)}
                  onOpenMaterialWorkspace={() => {
                    views.setMaterialEditorAsset(sortedAssets[0]);
                    views.setMaterialEditorSection("CLIP");
                  }}
                  onOpenPlaylist={() => views.setShowPlaylist(true)}
                  onOpenConcatRender={() => {
                    views.setConcatRenderPurpose("CONCAT");
                    views.setShowConcatRender(true);
                  }}
                  onOpenIntroStudio={() => void views.openWorkspace("INTRO")}
                  onOpenBgm={() => void views.openWorkspace("BGM")}
                  onOpenSubtitles={() => void views.openWorkspace("SUBTITLES")}
                />
              }
              footer={
                <>
                  <PendingPlacementSection
                    assets={derived.pendingAssets}
                    onDecidePlacement={(assetId) =>
                      views.setPlacementQueue((current) => [assetId, ...current.filter((id) => id !== assetId)])
                    }
                    onRemove={views.setConfirmRemoveAsset}
                  />
                  <RecentRemovalsSection
                    project={project}
                    onRestore={(assetId) => void actions.restoreMainAsset(assetId)}
                  />
                  <SubtitleReviewBanner project={project} onOpen={() => void views.openWorkspace("SUBTITLES")} />
                </>
              }
              onOpen={views.setSelectedAsset}
              onOpenExternalDirect={grid.handleCardOpenExternalDirect}
              onOpenExternalOptions={views.setExternalAsset}
              onOpenVolume={views.setVolumeAsset}
              onOpenMaterialAnalysis={views.handleCardOpenMaterialAnalysis}
              onOpenMediaInsertion={views.setMediaInsertionVideo}
              onRemove={views.setConfirmRemoveAsset}
              onAssetUpdated={actions.updateAsset}
              onProjectUpdated={actions.replaceProject}
              onMove={grid.handleCardMove}
              onGridDragStart={grid.handleCardGridDragStart}
              onGridDragEnter={grid.handleCardGridDragEnter}
              onGridDragEnd={grid.handleCardGridDragEnd}
            />
          )}

          <ConcatTimeline
            project={project}
            onSelectAsset={(assetId) => {
              setSelectedAssetId(assetId);
              locateAssetCard(assetId);
            }}
            onOpenCue={() => void views.openWorkspace("SUBTITLES")}
          />
          <AppFooter project={project} projectFilePath={store.projectFilePath} />
        </div>
      )}

      <ModalHost
        project={project}
        views={views}
        ui={ui}
        renderDefaults={list.renderDefaults}
        sortedAssets={sortedAssets}
        mainClips={mainClips}
        workspace={workspace}
        isCurrent={isCurrent}
        setNotice={setNotice}
        setProject={setProject}
        replaceProject={actions.replaceProject}
        updateAsset={actions.updateAsset}
        refreshRenderDefaults={list.refreshRenderDefaults}
        removeBusy={actions.removeBusy}
        onConfirmRemove={(asset) => void actions.removeAsset(asset)}
        onDecidePlacement={actions.decidePlacement}
        leaveGuard={
          files.leaveAction
            ? {
                action: files.leaveAction,
                busy: files.projectFileBusy,
                onCancel: () => files.setLeaveAction(undefined),
                onSaveFirst: () => void files.saveThenLeaveProject(),
                onDiscard: () => void files.discardAndLeaveProject(),
              }
            : undefined
        }
        closeConfirm={
          closeGuard.showCloseConfirmation
            ? {
                renderInProgress,
                powerActionStatus,
                onContinue: () => closeGuard.setShowCloseConfirmation(false),
                onConfirmClose: () => window.sourceApp.confirmAppClose(),
              }
            : undefined
        }
      />
    </main>
  );
}

export function App() {
  return (
    <ConfirmProvider>
      <AppShell />
    </ConfirmProvider>
  );
}
