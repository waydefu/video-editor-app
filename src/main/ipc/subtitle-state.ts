import type {
  SubtitleAiCheckJobSnapshot,
  SubtitleTimelineScope,
  SubtitleVisualAnalysisOptions,
  SubtitleVisualAnalysisProgress,
} from "../../shared/domain";
import type { ProjectContext } from "../services/project-store";
import type { SubtitleVisionDraft, SubtitleVisionFrame } from "../services/subtitle-vision-orchestrator";

/** Progress of an interrupted visual analysis, kept so a resume can continue from the next batch. */
export interface SubtitleVisualResumeData {
  videoPath?: string;
  selectionReason?: "PROJECT_CONCAT" | "LATEST_CONCAT" | "MANUAL_PATH" | "NONE";
  videoFingerprint?: string;
  contextRevision?: string;
  nextBatch?: number;
  drafts?: SubtitleVisionDraft[];
  frameSegments?: Record<string, SubtitleVisionFrame["segmentType"]>;
  progress?: SubtitleVisualAnalysisProgress;
}

/** An output location the renderer was authorised to write subtitles to (token -> entry). */
export interface SubtitleOutputToken {
  outputPath: string;
  createdAt: number;
  context: ProjectContext;
  draftCues?: { id: string; scope: SubtitleTimelineScope }[];
}

/**
 * Mutable subtitle/AI job state shared by the subtitle IPC module and the project-level gates in `ipc.ts`
 * (`assertNoRunningProjectJobs`, `blockingWorkReason`, the project-change reset). The subtitle module reads and writes
 * the fields directly; the gates only ask `hasRunningWork()` or call `resetForProjectChange()`.
 */
export class SubtitleState {
  exportController: AbortController | undefined;
  aiGenerateController: AbortController | undefined;
  materialController: AbortController | undefined;
  previewController: AbortController | undefined;
  visualController: AbortController | undefined;
  visualRunPromise: Promise<unknown> | undefined;
  aiCheckController: AbortController | undefined;
  aiCheckRunPromise: Promise<SubtitleAiCheckJobSnapshot> | undefined;
  aiCheckPaused = false;
  visualPaused = false;
  visualLastOptions: SubtitleVisualAnalysisOptions | undefined;
  lastManualVideoPath: string | undefined;
  explicitVideoPath: string | undefined;
  resumedSelectionReason: "PROJECT_CONCAT" | "LATEST_CONCAT" | "MANUAL_PATH" | undefined;
  visualResumeData: SubtitleVisualResumeData = {};
  readonly outputTokens = new Map<string, SubtitleOutputToken>();

  /** True while any subtitle or AI job holds a controller or a run promise (the project must not be switched). */
  hasRunningWork(): boolean {
    return Boolean(
      this.visualController ||
      this.aiCheckController ||
      this.aiCheckRunPromise ||
      this.aiGenerateController ||
      this.exportController ||
      this.previewController ||
      this.materialController,
    );
  }

  /** Drops everything that is tied to the previous project; running controllers are left to finish on their own. */
  resetForProjectChange(): void {
    this.outputTokens.clear();
    this.lastManualVideoPath = undefined;
    this.explicitVideoPath = undefined;
    this.resumedSelectionReason = undefined;
    this.visualLastOptions = undefined;
    this.visualResumeData = {};
  }
}
