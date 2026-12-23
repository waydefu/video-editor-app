import type { PreviewResolution, ProjectManifest, RenderVideoCodec, UserPreferences } from "../../shared/domain";
import { mainRenderSelections } from "../../shared/editing-rules";
import { introSegmentsForOutput } from "../../shared/intro-duration";
import { defaultMainStartCard, resolveRenderDefaults } from "../../shared/render-defaults";
import {
  buildEstimateRequest,
  buildRenderItems,
  buildRenderRequest,
  estimateItemsDurationMs,
  estimateTotalDurationMs,
  outputBlocker,
  resourceProfileFor,
  type RenderRequestSettings,
} from "../../shared/render-request";

export interface RenderChoices {
  purpose?: "CONCAT" | "INTRO";
  resolution?: PreviewResolution;
  videoCodec?: RenderVideoCodec;
}

/**
 * The render the output window would start with the user's saved settings, plus the caller's choices.
 * Throws the same plain-language reason the window shows when this project cannot be rendered.
 */
export function planRender(project: ProjectManifest, preferences: UserPreferences, choices: RenderChoices) {
  const purpose = choices.purpose ?? "CONCAT";
  const isMain = purpose === "CONCAT";
  const defaults = resolveRenderDefaults(preferences, {
    isClip: false,
    isIntro: !isMain,
    isMain,
    isYoutubeEligible: true,
    initialResolution: choices.resolution,
    hasIntroClips: project.introSegments.length > 0,
    projectName: project.name,
    assets: project.sources,
  });
  const prependIntro = Boolean(defaults.main?.prependIntro);
  const mainStartCard = defaults.main?.mainStartCard ?? defaultMainStartCard(project.name);
  const renderItems = buildRenderItems({
    assets: project.sources,
    effectiveIntroClips: introSegmentsForOutput(project.introSegments, project.introSegmentMaxDurationMs),
    isIntro: !isMain,
    isMain,
    mainClips: mainRenderSelections(project),
    prependIntro,
  });
  if (!renderItems.length) throw new Error(isMain ? "影片裡還沒有片段。" : "還沒有選好片頭片段。");
  const transitionSeconds = project.timelineTransitionSeconds;
  const generatesStartCard = isMain && prependIntro;
  const blocker = outputBlocker({ project, isMain, renderItems, transitionSeconds, generatesStartCard });
  if (blocker) throw new Error(blocker);
  const totalEstimatedDurationMs = estimateTotalDurationMs({
    itemsDurationMs: estimateItemsDurationMs(renderItems, transitionSeconds),
    isMain,
    prependIntro,
    mainStartCard,
    transitionSeconds,
  });
  if (totalEstimatedDurationMs === undefined) throw new Error("有片段的長度無效，請先檢查入出點。");
  const settings: Omit<RenderRequestSettings, "outputToken"> = {
    ...defaults,
    renderItems,
    transitionSeconds,
    videoCodec: choices.videoCodec ?? defaults.videoCodec,
    purpose,
    isMain,
    isClip: false,
    isYoutubeEligible: true,
    prependIntro,
    subtitleBurnIn: defaults.subtitleBurnIn ?? { enabled: false, tracks: [] },
    includeBgm: defaults.includeBgm ?? false,
    totalEstimatedDurationMs,
    resourceProfile: resourceProfileFor(defaults.lowMemorySegmented, defaults.highSpeedMode),
    mainStartCard,
  };
  return {
    settings,
    durationMs: totalEstimatedDurationMs,
    estimateRequest: (outputToken: string) =>
      buildEstimateRequest({
        ...settings,
        outputToken,
        expectedDurationMs: totalEstimatedDurationMs,
        generatesStartCard,
      }),
    renderRequest: (outputToken: string, acceptWarnings: boolean) =>
      buildRenderRequest({ ...settings, outputToken }, acceptWarnings),
  };
}
