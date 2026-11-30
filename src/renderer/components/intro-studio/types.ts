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

export interface IntroThumbnailState {
  signature: string;
  url: string;
}
