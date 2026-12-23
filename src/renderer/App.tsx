import { useEffect, useState } from "react";
import { useModalFocus } from "./modal-focus";
import { ConfirmProvider } from "./ui/ConfirmProvider";
import { DropZone } from "./app/DropZone";
import { MissingMediaBanner } from "./app/MissingMediaBanner";
import { ModalHost } from "./app/ModalHost";
import { ProjectHero } from "./app/ProjectHero";
import { PendingPlacementSection, RecentRemovalsSection, SubtitleReviewBanner } from "./app/SourcesSections";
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
import { FilmClock } from "./film/film-clock";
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
  /** A message about where the user's work is; it stays until the next one. */
  const [lastingNotice, setLastingNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [selectedAssetId, setSelectedAssetId] = useState<string>();
  const [wideLibrary, setWideLibrary] = useState(false);
  const [clock] = useState(() => new FilmClock());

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
  const { film } = derived;
  const imports = useImportFlow({ store, setNotice, setError, setPlacementQueue: views.setPlacementQueue });
  const files = useProjectFiles({
    store,
    closeProjectViews: views.closeProjectViews,
    confirmLeavePage: views.confirmLeavePage,
    setShowFileMenu: views.setShowFileMenu,
    resetImport: imports.resetImport,
    setNotice,
    setLastingNotice,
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
    setLastingNotice,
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
      clock.pause();
      clock.seek(0);
      setSelectedAssetId(undefined);
    },
  });

  // A finished message goes away by itself; one that offers to undo a removal stays until the next message.
  useEffect(() => {
    if (!notice || notice === lastingNotice || views.lastRemovedMainId) return;
    const timer = window.setTimeout(() => setNotice(undefined), 8_000);
    return () => window.clearTimeout(timer);
  }, [notice, lastingNotice, views.lastRemovedMainId]);

  if (!project || !film) {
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
  const runningOutput = backgroundJobs.find((job) => job.kind === "CONCAT_RENDER" && job.status === "RUNNING");
  /** Dropped files belong to the film, so the 剪輯 page is shown; it also carries the progress and the result. */
  const importDropped = async (dropped: readonly File[]) => {
    const allowed = views.confirmLeavePage();
    if (allowed !== true && !(await allowed)) return;
    views.closePage();
    await imports.runImport(dropped);
  };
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
    registerLeaveGuard: views.registerLeaveGuard,
    openMaterialAnalysis: views.openMaterialAnalysis,
    openAiSettings: () => views.setShowAiSettings(true),
    onUnsavedSubtitles: views.setUnsavedSubtitles,
    onProjectUpdated: setProject,
    close: views.closePage,
    openWorkspace: (id) => void views.openWorkspace(id),
  };
  const showHome = views.activeWorkspace === "SOURCES";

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
        activeWorkspace={views.activeWorkspace}
        hasMainClips={mainClips.length > 0}
        output={runningOutput}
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
          <NoticeArea
            notice={notice}
            error={error}
            restorableAssetId={restorableAssetId}
            onRestore={(assetId) => void actions.restoreMainAsset(assetId)}
          />
          <MissingMediaBanner key={project.id} project={project} setProject={setProject} setNotice={setNotice} />

          {project.sources.length === 0 ? (
            <ProjectHero {...heroProps} />
          ) : (
            <SourcesWorkspace
              project={project}
              assets={sortedAssets}
              film={film}
              clock={clock}
              viewMode={list.viewMode}
              wideLibrary={wideLibrary}
              onShowFilm={() => setWideLibrary(false)}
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
                  wide={wideLibrary}
                  onSortChange={(sortMode) => void list.changeSort(sortMode)}
                  onViewModeChange={(mode) => void list.changeViewMode(mode)}
                  onWideChange={setWideLibrary}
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
              onOpenMaterialAnalysis={views.openMaterialAnalysis}
              onOpenMediaInsertion={views.setMediaInsertionVideo}
              onRemove={views.setConfirmRemoveAsset}
              onAssetUpdated={actions.updateAsset}
              onProjectUpdated={actions.replaceProject}
              onMove={grid.handleCardMove}
              onError={setError}
              onGridDragStart={grid.handleCardGridDragStart}
              onGridDragEnter={grid.handleCardGridDragEnter}
              onGridDragEnd={grid.handleCardGridDragEnd}
            />
          )}

          <ConcatTimeline
            project={project}
            film={film}
            clock={clock}
            selectedAssetId={selectedAssetId ?? sortedAssets[0]?.id}
            onSelectAsset={(assetId) => {
              setSelectedAssetId(assetId);
              locateAssetCard(assetId);
            }}
            onMoveAsset={grid.moveAsset}
            onOpenMusic={() => void views.openWorkspace("BGM")}
            onOpenCue={() => void views.openWorkspace("SUBTITLES")}
          />
        </div>
      )}

      <DropZone disabled={imports.busy} onDrop={(dropped) => void importDropped(dropped)} />
      <ModalHost
        project={project}
        views={views}
        ui={ui}
        renderDefaults={list.renderDefaults}
        sortedAssets={sortedAssets}
        mainClips={mainClips}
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
