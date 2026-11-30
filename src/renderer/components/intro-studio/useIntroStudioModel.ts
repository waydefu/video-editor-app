import type { IntroStudioProps } from "./types";
import { useIntroState } from "./useIntroState";
import { useIntroLifecycleEffects } from "./useIntroLifecycleEffects";
import { useIntroOperations } from "./useIntroOperations";
import { useIntroDurationPlan } from "./useIntroDurationPlan";
import { useIntroAnalysis } from "./useIntroAnalysis";
import { useIntroSegments } from "./useIntroSegments";
import { useIntroPlayback } from "./useIntroPlayback";
import { useIntroPlaybackEffects } from "./useIntroPlaybackEffects";

/** Composes every Studio hook in the original effect order and exposes one flat model to the views. */
export function useIntroStudioModel(props: IntroStudioProps) {
  const introState = useIntroState(props);
  useIntroLifecycleEffects({ ...props, ...introState });
  const introOperations = useIntroOperations({ ...props, ...introState });
  const introDurationPlan = useIntroDurationPlan({ ...introState, ...introOperations });
  const introAnalysis = useIntroAnalysis({ ...props, ...introOperations, ...introState, ...introDurationPlan });
  const introSegments = useIntroSegments({ ...props, ...introState, ...introDurationPlan, ...introOperations });
  const introPlayback = useIntroPlayback({ ...props, ...introState });
  useIntroPlaybackEffects({ ...introState, ...introPlayback });

  return {
    ...props,
    ...introState,
    ...introOperations,
    ...introDurationPlan,
    ...introAnalysis,
    ...introSegments,
    ...introPlayback,
  };
}

export type IntroStudioModel = ReturnType<typeof useIntroStudioModel>;
