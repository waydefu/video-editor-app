import type { ProjectManifest } from "../../../shared/domain";

export interface SubtitleStudioProps {
  project: ProjectManifest;
  timelineDurationMs: number;
  onProjectUpdated(project: ProjectManifest): void;
  onOpenAiSettings(): void;
  onUnsavedChange?(dirty: boolean): void;
  onClose(): void;
}
