import type {
  ConcatRenderEstimate,
  RenderTempLocationConfig,
  RenderTempLocationStatus,
  ResumeStorageAnalysis,
} from "../../../shared/domain";

type StorageMove = ResumeStorageAnalysis["plan"]["moveItems"][number];

export function selectWizardMoves(
  analysis: ResumeStorageAnalysis | undefined,
  artifactIds: readonly string[],
): StorageMove[] {
  return analysis?.plan.moveItems.filter((item) => artifactIds.includes(item.artifactId)) ?? [];
}

export function totalMoveBytes(moves: readonly StorageMove[]): number {
  return moves.reduce((sum, item) => sum + item.sizeBytes, 0);
}

/** Free bytes of a volume after the selected wizard moves are applied; undefined for unknown locations. */
export function projectedFreeAfter(
  analysis: ResumeStorageAnalysis | undefined,
  moves: readonly StorageMove[],
  locationId: string,
): number | undefined {
  const location = analysis?.volumes.find((volume) => volume.locationId === locationId);
  if (!location) return undefined;
  const movedOut = moves
    .filter((item) => item.sourceLocationId === locationId)
    .reduce((sum, item) => sum + item.sizeBytes, 0);
  const movedIn = moves
    .filter((item) => item.destinationLocationId === locationId)
    .reduce((sum, item) => sum + item.sizeBytes, 0);
  return location.freeBytes + movedOut - movedIn;
}

/** True when targetPath is a registered TEMP root or lives inside one (case-insensitive, slash-normalized). */
export function isRegisteredTempPath(
  targetPath: string,
  locations: ReadonlyArray<Pick<RenderTempLocationConfig, "path">>,
): boolean {
  const normalized = targetPath.replaceAll("\\", "/").toLocaleLowerCase();
  return locations.some((location) => {
    const root = location.path.replaceAll("\\", "/").replace(/\/$/, "").toLocaleLowerCase();
    return normalized === root || normalized.startsWith(`${root}/`);
  });
}

/** Rough primary/fallback TEMP split shown in the pre-render preflight panel. */
export function summarizePreflightTemps(
  estimate: ConcatRenderEstimate | undefined,
  tempLocationStatuses: readonly RenderTempLocationStatus[],
) {
  const preflightTemps = estimate?.tempLocationStatuses ?? tempLocationStatuses;
  const preflightPrimary = preflightTemps.find((item) => item.role === "PRIMARY");
  const preflightFallback = preflightTemps.find(
    (item) => item.role === "FALLBACK" && item.volume !== preflightPrimary?.volume,
  );
  const roughPrimaryTempBytes = Math.min(
    estimate?.estimatedTemporaryBytes ?? 0,
    preflightPrimary?.schedulableBytes ?? 0,
  );
  const roughFallbackTempBytes = Math.max(0, (estimate?.estimatedTemporaryBytes ?? 0) - roughPrimaryTempBytes);
  return { preflightTemps, preflightPrimary, preflightFallback, roughPrimaryTempBytes, roughFallbackTempBytes };
}
