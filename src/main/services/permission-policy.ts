/**
 * The app uses two web permissions, both only in its own main window: microphone capture (voice input) and
 * fullscreen (the fullscreen button of its video players).
 * Used by both the async request handler and the synchronous check handler so they cannot drift apart.
 */
export function isAllowedPermission(
  isMainWindow: boolean,
  permission: string,
  requestedMedia: readonly string[] | undefined,
): boolean {
  if (isMainWindow && permission === "fullscreen") return true;
  if (!isMainWindow || permission !== "media") return false;
  const media = requestedMedia ?? [];
  return media.includes("audio") && !media.includes("video");
}
