import { useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { OutputSelection, PreviewRenderPurpose } from "../../../shared/domain";
import { suggestedFileName } from "./render-format";

/**
 * The render output destination. Every request takes a revision number so a late
 * automatic-name response can never overwrite a location the user chose meanwhile.
 */
export function useOutputTarget({
  purpose,
  setError,
}: {
  purpose: PreviewRenderPurpose;
  setError: Dispatch<SetStateAction<string | undefined>>;
}) {
  const [output, setOutput] = useState<OutputSelection>();
  const outputRevision = useRef(0);

  const prepareAutomaticOutput = async (preserveExistingError = false) => {
    const revision = ++outputRevision.current;
    if (!preserveExistingError) setError(undefined);
    try {
      const prepared = await window.sourceApp.prepareConcatOutput(suggestedFileName(purpose));
      if (revision === outputRevision.current) setOutput(prepared);
    } catch (reason) {
      if (revision === outputRevision.current && !preserveExistingError)
        setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const chooseOutput = async () => {
    setError(undefined);
    try {
      const selected = await window.sourceApp.chooseConcatOutput(suggestedFileName(purpose));
      if (selected) {
        outputRevision.current += 1;
        setOutput(selected);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  return { output, prepareAutomaticOutput, chooseOutput };
}
