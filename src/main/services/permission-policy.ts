/**
 * The only web permission the app uses is microphone capture (voice input) for its own main window.
 * Used by both the async request handler and the synchronous check handler so they cannot drift apart.
 */
export function isAllowedPermission(
  isMainWindow: boolean,
  permission: string,
  requestedMedia: readonly string[] | undefined,
): boolean {
  if (!isMainWindow || permission !== "media") return false;
  const media = requestedMedia ?? [];
  return media.includes("audio") && !media.includes("video");
}
