import { useEffect, useState } from "react";
import { playCloseChime } from "./close-chime";

/** The window-close request from main opens a second, friendly confirmation instead of closing at once. */
export function useAppCloseGuard() {
  const [showCloseConfirmation, setShowCloseConfirmation] = useState(false);

  useEffect(() => {
    const offAppCloseRequested = window.sourceApp.onAppCloseRequested(() => {
      setShowCloseConfirmation(true);
      playCloseChime();
    });
    return () => offAppCloseRequested?.();
  }, []);

  return { showCloseConfirmation, setShowCloseConfirmation };
}
