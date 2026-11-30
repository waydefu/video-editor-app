import { ResumeOfferSummary } from "./ResumeOfferSummary";
import { ResumeCompatibilityView } from "./ResumeCompatibilityView";
import { ResumeStorageAnalysisView } from "./ResumeStorageAnalysisView";
import { StorageWizardDialog } from "./StorageWizardDialog";
import { TemporaryInventoryPanel } from "./TemporaryInventoryPanel";
import { ResumeOfferActions } from "./ResumeOfferActions";
import type {
  RenderResumeOffer,
  ResumeCompatibilityReport,
  ResumeStorageAnalysis,
  ResumeStorageVolumeAnalysis,
  TemporaryArtifactInventory,
} from "../../../shared/domain";
import type { Dispatch, SetStateAction } from "react";

export interface ResumeOfferPanelProps {
  resumeOffer: RenderResumeOffer;
  remapFromRoot: string;
  setRemapFromRoot: Dispatch<SetStateAction<string>>;
  storageActionBusy: boolean;
  scanManualMoveAndContinue: (allowAutoResume?: boolean) => Promise<void>;
  chooseMovedArtifactFolder: () => Promise<void>;
  resumeCompatibility: ResumeCompatibilityReport | undefined;
  resumeStorageAnalysis: ResumeStorageAnalysis | undefined;
  executeSuggestedStoragePlan: () => Promise<void>;
  storageWizardOpen: boolean;
  storageWizardTotalBytes: number;
  storageWizardPrimary: ResumeStorageVolumeAnalysis | undefined;
  storageWizardFallback: ResumeStorageVolumeAnalysis | undefined;
  projectedFreeAfter: (locationId: string) => number | undefined;
  storageWizardArtifactIds: string[];
  setStorageWizardArtifactIds: Dispatch<SetStateAction<string[]>>;
  isRegisteredTempPath: (targetPath: string) => boolean;
  revealStoragePath: (targetPath: string) => Promise<void>;
  clipboardWriteAvailable: boolean;
  copyStoragePath: (targetPath: string) => Promise<void>;
  storageWizardAutoResume: boolean;
  setStorageWizardAutoResume: Dispatch<SetStateAction<boolean>>;
  chooseRecoveryDestination: () => Promise<boolean>;
  submitStorageWizard: () => Promise<void>;
  setStorageWizardOpen: Dispatch<SetStateAction<boolean>>;
  temporaryInventory: TemporaryArtifactInventory | undefined;
  selectedArtifactIds: string[];
  setSelectedArtifactIds: Dispatch<SetStateAction<string[]>>;
  executeSelectedCleanup: (action: "DELETE" | "MOVE") => Promise<void>;
  resumeAnalysisBusy: boolean;
  analyzeResume: () => Promise<void>;
  remapBusy: boolean;
  remapMissingResumeSegments: () => Promise<void>;
  resumeRender: (
    confirmBeforeResume?: boolean,
    checkpointIdOverride?: string | undefined,
    compatibilityOverride?: ResumeCompatibilityReport | undefined,
  ) => Promise<void>;
  discardResume: () => Promise<void>;
}

export function ResumeOfferPanel({
  resumeOffer,
  remapFromRoot,
  setRemapFromRoot,
  storageActionBusy,
  scanManualMoveAndContinue,
  chooseMovedArtifactFolder,
  resumeCompatibility,
  resumeStorageAnalysis,
  executeSuggestedStoragePlan,
  storageWizardOpen,
  storageWizardTotalBytes,
  storageWizardPrimary,
  storageWizardFallback,
  projectedFreeAfter,
  storageWizardArtifactIds,
  setStorageWizardArtifactIds,
  isRegisteredTempPath,
  revealStoragePath,
  clipboardWriteAvailable,
  copyStoragePath,
  storageWizardAutoResume,
  setStorageWizardAutoResume,
  chooseRecoveryDestination,
  submitStorageWizard,
  setStorageWizardOpen,
  temporaryInventory,
  selectedArtifactIds,
  setSelectedArtifactIds,
  executeSelectedCleanup,
  resumeAnalysisBusy,
  analyzeResume,
  remapBusy,
  remapMissingResumeSegments,
  resumeRender,
  discardResume,
}: ResumeOfferPanelProps) {
  return (
    <section className="render-resume-offer" role="status" aria-label="未完成轉檔續轉">
      <div>
        <ResumeOfferSummary
          resumeOffer={resumeOffer}
          remapFromRoot={remapFromRoot}
          setRemapFromRoot={setRemapFromRoot}
          storageActionBusy={storageActionBusy}
          scanManualMoveAndContinue={scanManualMoveAndContinue}
          chooseMovedArtifactFolder={chooseMovedArtifactFolder}
        />
        <ResumeCompatibilityView resumeCompatibility={resumeCompatibility} resumeOffer={resumeOffer} />
        <ResumeStorageAnalysisView
          resumeStorageAnalysis={resumeStorageAnalysis}
          resumeOffer={resumeOffer}
          storageActionBusy={storageActionBusy}
          executeSuggestedStoragePlan={executeSuggestedStoragePlan}
        />
        <StorageWizardDialog
          storageWizardOpen={storageWizardOpen}
          resumeStorageAnalysis={resumeStorageAnalysis}
          resumeOffer={resumeOffer}
          storageWizardTotalBytes={storageWizardTotalBytes}
          storageWizardPrimary={storageWizardPrimary}
          storageWizardFallback={storageWizardFallback}
          projectedFreeAfter={projectedFreeAfter}
          storageWizardArtifactIds={storageWizardArtifactIds}
          storageActionBusy={storageActionBusy}
          setStorageWizardArtifactIds={setStorageWizardArtifactIds}
          isRegisteredTempPath={isRegisteredTempPath}
          revealStoragePath={revealStoragePath}
          clipboardWriteAvailable={clipboardWriteAvailable}
          copyStoragePath={copyStoragePath}
          storageWizardAutoResume={storageWizardAutoResume}
          setStorageWizardAutoResume={setStorageWizardAutoResume}
          chooseRecoveryDestination={chooseRecoveryDestination}
          scanManualMoveAndContinue={scanManualMoveAndContinue}
          submitStorageWizard={submitStorageWizard}
          setStorageWizardOpen={setStorageWizardOpen}
        />
        <TemporaryInventoryPanel
          temporaryInventory={temporaryInventory}
          storageActionBusy={storageActionBusy}
          selectedArtifactIds={selectedArtifactIds}
          setSelectedArtifactIds={setSelectedArtifactIds}
          executeSelectedCleanup={executeSelectedCleanup}
        />
      </div>
      <ResumeOfferActions
        resumeAnalysisBusy={resumeAnalysisBusy}
        storageActionBusy={storageActionBusy}
        analyzeResume={analyzeResume}
        resumeOffer={resumeOffer}
        remapBusy={remapBusy}
        remapMissingResumeSegments={remapMissingResumeSegments}
        resumeCompatibility={resumeCompatibility}
        resumeStorageAnalysis={resumeStorageAnalysis}
        resumeRender={resumeRender}
        discardResume={discardResume}
      />
    </section>
  );
}
