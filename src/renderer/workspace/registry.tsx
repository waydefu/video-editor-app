import { AiPublishStudio } from "../components/AiPublishStudio";
import { BgmStudio } from "../components/BgmStudio";
import { IntroStudio } from "../components/IntroStudio";
import { OutputHistoryModal } from "../components/OutputHistoryModal";
import { WatermarkSettingsModal } from "../components/WatermarkSettingsModal";
import { YoutubeSettingsModal } from "../components/YoutubeSettingsModal";
import { SubtitlesPanel } from "../app/WorkspacePanels";
import type { ProjectViews } from "../app/useProjectViews";
import type { WorkspaceEntry, WorkspaceEntryProps, WorkspaceId } from "./types";

/* ---- page entries (full pages below the step bar) ---- */

function BgmPage({ ctx }: WorkspaceEntryProps) {
  return (
    <BgmStudio
      project={ctx.project}
      timelineDurationMs={ctx.timelineDurationMs}
      onProjectUpdated={ctx.onProjectUpdated}
    />
  );
}

function WatermarkPage({ ctx }: WorkspaceEntryProps) {
  return <WatermarkSettingsModal project={ctx.project} onProjectUpdated={ctx.onProjectUpdated} />;
}

function IntroPage({ ctx }: WorkspaceEntryProps) {
  const { views } = ctx;
  return (
    <IntroStudio
      project={ctx.project}
      videos={ctx.sortedVideos}
      onClose={ctx.close}
      onProjectUpdated={ctx.onProjectUpdated}
      onOpenMaterialAnalysis={(asset) => {
        views.setMaterialAnalysisScope("INTRO");
        views.setMaterialAnalysisAsset(asset);
      }}
    />
  );
}

function OutputsPage() {
  return <OutputHistoryModal />;
}

function PublishPage() {
  return <YoutubeSettingsModal page />;
}

function AiPublishPage({ ctx }: WorkspaceEntryProps) {
  return <AiPublishStudio project={ctx.project} onProjectUpdated={ctx.onProjectUpdated} onClose={ctx.close} />;
}

function BgmPage({ ctx }: WorkspaceEntryProps) {
  return (
    <BgmStudio
      project={ctx.project}
      timelineDurationMs={ctx.timelineDurationMs}
      onProjectUpdated={ctx.onProjectUpdated}
      onClose={ctx.close}
    />
  );
}

function WatermarkPage({ ctx }: WorkspaceEntryProps) {
  return <WatermarkSettingsModal project={ctx.project} onProjectUpdated={ctx.onProjectUpdated} />;
}

/* ---- legacy dialog entries (still modals over 01; convert one at a time) ---- */

function SubtitlesDialog({ ctx }: WorkspaceEntryProps) {
  return (
    <SubtitlesPanel
      project={ctx.project}
      views={ctx.views}
      timelineDurationMs={ctx.timelineDurationMs}
      onProjectUpdated={ctx.onProjectUpdated}
    />
  );
}

/**
 * id -> entry. Convert a workspace by changing its entry (see types.ts). Dialog entries are
 * mounted by ModalHost in the order below (later = on top).
 */
export const WORKSPACE_REGISTRY: Record<WorkspaceId, WorkspaceEntry> = {
  SOURCES: { kind: "home" },
  INTRO: { kind: "page", Component: IntroPage },
  BGM: { kind: "page", Component: BgmPage },
  SUBTITLES: { kind: "dialog", Component: SubtitlesDialog, isOpen: (v) => v.showSubtitles },
  WATERMARK: { kind: "page", Component: WatermarkPage },
  OUTPUTS: { kind: "page", Component: OutputsPage },
  PUBLISH: { kind: "page", Component: PublishPage },
  AI_PUBLISH: { kind: "page", Component: AiPublishPage },
};

/** Step shown as current: the open page, else the first open dialog step, else 01 素材. */
export function currentWorkspace(activeWorkspace: WorkspaceId, views: ProjectViews): WorkspaceId {
  if (activeWorkspace !== "SOURCES") return activeWorkspace;
  const open = (Object.keys(WORKSPACE_REGISTRY) as WorkspaceId[]).find((id) => {
    const entry = WORKSPACE_REGISTRY[id];
    return entry.kind === "dialog" && entry.isOpen(views);
  });
  return open ?? "SOURCES";
}
