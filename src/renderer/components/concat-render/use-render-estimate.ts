import { useEffect, useState } from "react";
import type {
  ConcatRenderEstimate,
  OutputSelection,
  PreviewResolution,
  RenderHardwareCapabilities,
  RenderTempLocationConfig,
  RenderVideoCodec,
  TransitionDurationSec,
} from "../../../shared/domain";
import { buildEstimateRequest } from "./render-plan";
import type { RenderItem, RenderResourceProfile } from "./render-plan";
import { userErrorMessage } from "../../user-error";

export interface RenderEstimateInputs {
  isMain: boolean;
  highSpeedMode: boolean;
  lowMemorySegmented: boolean;
  maximumRenderRamGiB: number;
  maximumRenderTempGiB: number | "AUTO";
  tempLocations: RenderTempLocationConfig[];
  tempLocationSelection: "AUTO" | "PRIMARY" | "FALLBACK";
  output: OutputSelection | undefined;
  prependIntro: boolean;
  renderItems: RenderItem[];
  resolution: PreviewResolution;
  resourceProfile: RenderResourceProfile;
  totalEstimatedDurationMs: number | undefined;
  transitionSeconds: TransitionDurationSec;
  videoCodec: RenderVideoCodec;
  renderTempRefreshKey: number;
}

/**
 * Pre-render disk/RAM/time estimate. Each run is guarded by an `active` flag so a late
 * response for superseded inputs (or after unmount) never overwrites newer state.
 */
export function useRenderEstimate(
  inputs: RenderEstimateInputs,
  onHardwareCapabilities: (capabilities: RenderHardwareCapabilities) => void,
) {
  const {
    isMain,
    highSpeedMode,
    lowMemorySegmented,
    maximumRenderRamGiB,
    maximumRenderTempGiB,
    tempLocations,
    tempLocationSelection,
    output,
    prependIntro,
    renderItems,
    resolution,
    resourceProfile,
    totalEstimatedDurationMs,
    transitionSeconds,
    videoCodec,
    renderTempRefreshKey,
  } = inputs;
  const [renderEstimate, setRenderEstimate] = useState<ConcatRenderEstimate>();
  const [estimateBusy, setEstimateBusy] = useState(false);
  const [estimateError, setEstimateError] = useState<string>();

  useEffect(() => {
    if (!output || totalEstimatedDurationMs === undefined || !window.sourceApp.estimateConcatRender) {
      setEstimateBusy(false);
      setRenderEstimate(undefined);
      setEstimateError(undefined);
      return;
    }
    let active = true;
    setEstimateBusy(true);
    void window.sourceApp
      .estimateConcatRender(
        buildEstimateRequest({
          outputToken: output.token,
          expectedDurationMs: totalEstimatedDurationMs,
          resolution,
          videoCodec,
          lowMemorySegmented,
          highSpeedMode,
          resourceProfile,
          maximumRenderRamGiB,
          maximumRenderTempGiB,
          tempLocations,
          tempLocationSelection,
          renderItems,
          transitionSeconds,
          generatesStartCard: isMain && prependIntro,
        }),
      )
      .then((estimate) => {
        if (active) {
          setRenderEstimate(estimate);
          if (estimate.hardwareCapabilities) onHardwareCapabilities(estimate.hardwareCapabilities);
          setEstimateError(estimate.canRender ? undefined : estimate.warning);
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setRenderEstimate(undefined);
          setEstimateError(userErrorMessage(reason));
        }
      })
      .finally(() => {
        if (active) setEstimateBusy(false);
      });
    return () => {
      active = false;
    };
  }, [
    isMain,
    highSpeedMode,
    lowMemorySegmented,
    maximumRenderRamGiB,
    maximumRenderTempGiB,
    tempLocations,
    tempLocationSelection,
    output?.token,
    prependIntro,
    renderItems,
    resolution,
    totalEstimatedDurationMs,
    transitionSeconds,
    videoCodec,
    renderTempRefreshKey,
  ]);

  return { renderEstimate, setRenderEstimate, estimateBusy, estimateError, setEstimateError };
}
