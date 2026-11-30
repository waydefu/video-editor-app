import type {
  RenderTempLocationConfig,
  RenderTempLocationStatus,
  ResumeStorageAnalysis,
  ResumeStorageExecutionResult,
  TemporaryArtifactActionResult,
  TemporaryArtifactInventory,
} from "../../../shared/domain";

export type RenderTempApi = typeof window.sourceApp & {
  listRenderTempLocations(): Promise<RenderTempLocationStatus[]>;
  chooseRenderTempLocation(): Promise<{
    path: string;
    volume: string;
    freeBytes: number;
    capacityBytes: number;
  } | null>;
  setRenderTempLocations(locations: RenderTempLocationConfig[]): Promise<RenderTempLocationConfig[]>;
};

export type V083StorageApi = typeof window.sourceApp & {
  analyzeConcatRenderStorage?(checkpointId: string): Promise<ResumeStorageAnalysis>;
  executeConcatRenderStoragePlan?(request: {
    checkpointId: string;
    planId: string;
    artifactIds: string[];
  }): Promise<ResumeStorageExecutionResult>;
  scanAndRemapConcatRenderArtifacts?(
    checkpointId: string,
  ): Promise<import("../../../shared/domain").ResumeArtifactRecoveryResult>;
  analyzeTemporaryArtifacts?(): Promise<TemporaryArtifactInventory>;
  executeTemporaryArtifactActions?(request: {
    inventoryCapturedAt: string;
    artifactIds: string[];
    action: "DELETE" | "MOVE";
    destinationRoot?: string;
  }): Promise<TemporaryArtifactActionResult>;
  revealRegisteredRenderTempPath?(targetPath: string): Promise<void>;
};
