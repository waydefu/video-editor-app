import type { ProjectManifest, SourceAsset } from "../../../shared/domain";

export interface IntroStudioProps {
  project: ProjectManifest;
  videos: SourceAsset[];
  onClose: () => void;
  onProjectUpdated: (project: ProjectManifest) => void;
  onOpenMaterialAnalysis?: (asset: SourceAsset) => void;
}

export interface IntroPreviewMedia {
  url: string;
  mode: "ORIGINAL" | "CLIP_PROXY" | "IMAGE";
}

/** What happened to the last clips added by hand; shown beside the buttons that added them. */
export interface ManualAddResult {
  tone: "success" | "warning" | "error";
  text: string;
}

export interface IntroThumbnailState {
  signature: string;
  url: string;
}
