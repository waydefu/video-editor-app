import { AiPublishStudio } from "../components/AiPublishStudio";
import { BgmStudio } from "../components/BgmStudio";
import { IntroStudio } from "../components/IntroStudio";
import { OutputHistoryModal } from "../components/OutputHistoryModal";
import { WatermarkSettingsModal } from "../components/WatermarkSettingsModal";
import { YoutubeSettingsModal } from "../components/YoutubeSettingsModal";
import { SubtitleStudio } from "../components/SubtitleStudio";
import type { ProjectViews } from "../app/useProjectViews";
import type { WorkspaceEntry, WorkspaceEntryProps, WorkspaceId } from "./types";

/* ---- page entries (full pages below the step bar) ---- */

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

function SubtitlesPage({ ctx }: WorkspaceEntryProps) {
  const { views } = ctx;
  return (
    <SubtitleStudio
      project={ctx.project}
      timelineDurationMs={ctx.timelineDurationMs}
      onProjectUpdated={ctx.onProjectUpdated}
      onUnsavedChange={views.setUnsavedSubtitles}
      onOpenAiSettings={() => views.setShowAiSettings(true)}
    />
  );
}

/* ---- legacy dialog entries (still modals over 01; convert one at a time) ---- */

function IntroDialog({ ctx }: WorkspaceEntryProps) {
  const { views } = ctx;
  return (
    <IntroStudio
      project={ctx.project}
      videos={ctx.sortedVideos}
      onClose={() => views.setShowIntroStudio(false)}
      onProjectUpdated={ctx.onProjectUpdated}
      onOpenMaterialAnalysis={(asset) => {
        views.setMaterialAnalysisScope("INTRO");
        views.setMaterialAnalysisAsset(asset);
      }}
    />
  );
}

function OutputsDialog({ ctx }: WorkspaceEntryProps) {
  const { views } = ctx;
  return (
    <OutputHistoryModal
      onOpenYoutubeSettings={() => views.setShowYoutubeSettings(true)}
      onClose={() => views.setShowOutputHistory(false)}
    />
  );
}

function PublishDialog({ ctx }: WorkspaceEntryProps) {
  return <YoutubeSettingsModal onClose={() => ctx.views.setShowYoutubeSettings(false)} />;
}

function AiPublishDialog({ ctx }: WorkspaceEntryProps) {
  return (
    <AiPublishStudio
      project={ctx.project}
      onProjectUpdated={ctx.onProjectUpdated}
      onClose={() => ctx.views.setShowAiPublish(false)}
    />
  );
}

/**
 * id -> entry. Convert a workspace by changing its entry (see types.ts). Dialog entries are
 * mounted by ModalHost in the order below (later = on top).
 */
export const WORKSPACE_REGISTRY: Record<WorkspaceId, WorkspaceEntry> = {
  SOURCES: { kind: "home" },
  INTRO: { kind: "dialog", Component: IntroDialog, isOpen: (v) => v.showIntroStudio },
  BGM: { kind: "page", Component: BgmPage },
  SUBTITLES: { kind: "page", Component: SubtitlesPage },
  WATERMARK: { kind: "page", Component: WatermarkPage },
  OUTPUTS: { kind: "dialog", Component: OutputsDialog, isOpen: (v) => v.showOutputHistory },
  PUBLISH: { kind: "dialog", Component: PublishDialog, isOpen: (v) => v.showYoutubeSettings },
  AI_PUBLISH: { kind: "dialog", Component: AiPublishDialog, isOpen: (v) => v.showAiPublish },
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
