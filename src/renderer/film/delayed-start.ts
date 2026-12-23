import { useEffect, useState } from "react";

/** One start at a time after a delay; starting again, cancelling or unmounting drops one that still waits. */
export function useDelayedStart() {
  const [delayed] = useState(() => {
    let timer: number | undefined;
    const cancel = () => window.clearTimeout(timer);
    return {
      cancel,
      start(run: () => void, delayMs = 0) {
        cancel();
        if (delayMs > 0) timer = window.setTimeout(run, delayMs);
        else run();
      },
    };
  });
  useEffect(() => delayed.cancel, [delayed]);
  return delayed;
}
