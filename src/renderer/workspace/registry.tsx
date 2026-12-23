import type { ComponentType } from "react";
import { AiPublishStudio } from "../components/AiPublishStudio";
import { BgmStudio } from "../components/BgmStudio";
import { IntroStudio } from "../components/IntroStudio";
import { SubtitleStudio } from "../components/SubtitleStudio";
import { OutputHistoryModal } from "../components/OutputHistoryModal";
import { WatermarkSettingsModal } from "../components/WatermarkSettingsModal";
import { YoutubeSettingsModal } from "../components/YoutubeSettingsModal";
import type { WorkspaceEntryProps, WorkspaceId } from "./types";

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
  return (
    <IntroStudio
      project={ctx.project}
      videos={ctx.sortedVideos}
      onClose={ctx.close}
      onProjectUpdated={ctx.onProjectUpdated}
      onOpenMaterialAnalysis={(asset) => ctx.openMaterialAnalysis(asset, "INTRO")}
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
  return <AiPublishStudio project={ctx.project} onProjectUpdated={ctx.onProjectUpdated} />;
}

function SubtitlesPage({ ctx }: WorkspaceEntryProps) {
  return (
    <SubtitleStudio
      project={ctx.project}
      timelineDurationMs={ctx.timelineDurationMs}
      onProjectUpdated={ctx.onProjectUpdated}
      onUnsavedChange={ctx.onUnsavedSubtitles}
      onOpenAiSettings={ctx.openAiSettings}
    />
  );
}

/** Every page except 剪輯, which the shell renders itself. */
export const WORKSPACE_PAGES: Record<Exclude<WorkspaceId, "SOURCES">, ComponentType<WorkspaceEntryProps>> = {
  INTRO: IntroPage,
  BGM: BgmPage,
  SUBTITLES: SubtitlesPage,
  WATERMARK: WatermarkPage,
  OUTPUTS: OutputsPage,
  PUBLISH: PublishPage,
  AI_PUBLISH: AiPublishPage,
};
