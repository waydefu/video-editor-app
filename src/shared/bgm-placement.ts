import type { BgmScopeSelection, BgmTrack } from "./domain";

/**
 * Where the music plays in the finished film: one continuous mix from the start when both scopes are on, otherwise only
 * from the main film on, or only until the intro ends. The renderer and the preview both use this.
 */
export function selectBgmTracksForScopes(
  tracks: readonly BgmTrack[],
  scopes: BgmScopeSelection,
  boundaries?: { introEndMs: number; mainStartMs: number },
): BgmTrack[] {
  if (!scopes.intro && !scopes.main) return [];
  if (!boundaries || (scopes.intro && scopes.main)) return tracks.map((track) => ({ ...track }));
  if (scopes.main) {
    return tracks.map((track) => ({
      ...track,
      timelineInMs: track.timelineInMs + boundaries.mainStartMs,
      timelineOutMs: track.timelineOutMs + boundaries.mainStartMs,
    }));
  }
  return tracks.flatMap((track) => {
    const timelineOutMs = Math.min(track.timelineOutMs, boundaries.introEndMs);
    if (track.timelineInMs >= boundaries.introEndMs || timelineOutMs <= track.timelineInMs) return [];
    const durationMs = timelineOutMs - track.timelineInMs;
    return [
      {
        ...track,
        timelineOutMs,
        sourceOutMs: Math.min(track.sourceOutMs, track.sourceInMs + durationMs),
        fadeOutMs: Math.min(durationMs, Math.max(track.fadeOutMs, 1_500)),
      },
    ];
  });
}
