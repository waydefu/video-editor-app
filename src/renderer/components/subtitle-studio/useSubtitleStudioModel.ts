import type { SubtitleStudioProps } from "./types";
import { useStudioState } from "./useStudioState";
import { useCueListFollow } from "./useCueListFollow";
import { useStudioBootstrap } from "./useStudioBootstrap";
import { useSubtitleDraftSync } from "./useSubtitleDraftSync";
import { useProjectPreviewLifecycle } from "./useProjectPreviewLifecycle";
import { usePositionEditorFocus } from "./usePositionEditorFocus";
import { useCuePersistence } from "./useCuePersistence";
import { useCueEditing } from "./useCueEditing";
import { useVisualDraftTools } from "./useVisualDraftTools";
import { useReviewQueue } from "./useReviewQueue";
import { useAiGeneration } from "./useAiGeneration";
import { useSubtitleFiles } from "./useSubtitleFiles";
import { useStudioNavigation } from "./useStudioNavigation";
import { useStudioPlayback } from "./useStudioPlayback";
import { useStudioKeyboard } from "./useStudioKeyboard";
import { useStudioPlaybackEffects } from "./useStudioPlaybackEffects";

/** Composes every Studio hook in the original effect order and exposes one flat model to the views. */
export function useSubtitleStudioModel(props: SubtitleStudioProps) {
  const studioState = useStudioState(props);
  useCueListFollow({ ...studioState });
  useStudioBootstrap({ ...props, ...studioState });
  useSubtitleDraftSync({ ...props, ...studioState });
  useProjectPreviewLifecycle({ ...studioState });
  usePositionEditorFocus({ ...studioState });
  const cuePersistence = useCuePersistence({ ...props, ...studioState });
  const cueEditing = useCueEditing({ ...props, ...studioState, ...cuePersistence });
  const visualDraftTools = useVisualDraftTools({ ...studioState, ...cuePersistence });
  const reviewQueue = useReviewQueue({ ...props, ...studioState, ...cuePersistence });
  const aiGeneration = useAiGeneration({ ...props, ...studioState });
  const subtitleFiles = useSubtitleFiles({ ...studioState, ...cuePersistence });
  const studioNavigation = useStudioNavigation({ ...props, ...studioState });
  const studioPlayback = useStudioPlayback({ ...props, ...studioState });
  useStudioKeyboard({ ...studioState, ...cuePersistence, ...studioPlayback, ...studioNavigation, ...cueEditing });
  useStudioPlaybackEffects({ ...studioState });

  return {
    ...props,
    ...studioState,
    ...cuePersistence,
    ...cueEditing,
    ...visualDraftTools,
    ...reviewQueue,
    ...aiGeneration,
    ...subtitleFiles,
    ...studioNavigation,
    ...studioPlayback,
  };
}

export type SubtitleStudioModel = ReturnType<typeof useSubtitleStudioModel>;
