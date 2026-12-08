import type { ConcatRenderRequest, ProjectManifest, ShortsBgmSelection } from "./domain";

export const SHORTS_BGM_MAX_VOLUME_PERCENT = 300;

/**
 * Validates the Shorts-only whole-track BGM choice at the IPC/render boundary.
 * Returns undefined when absent. The track must exist on the BGM page; the
 * page's timeline placement is never used for Shorts.
 */
export function validateShortsBgm(
  request: Pick<ConcatRenderRequest, "shortsBgm" | "purpose">,
  project?: Pick<ProjectManifest, "bgmTracks">,
): ShortsBgmSelection | undefined {
  const raw: unknown = request.shortsBgm;
  if (raw === undefined) return undefined;
  if (request.purpose !== "SHORTS") throw new Error("只有 Shorts 輸出可以指定單一背景配樂。");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Shorts 背景配樂設定格式無效。");
  const { trackId, volumePercent } = raw as Record<string, unknown>;
  if (typeof trackId !== "string" || !trackId || trackId.length > 200) throw new Error("Shorts 背景配樂的曲目無效。");
  if (
    typeof volumePercent !== "number" ||
    !Number.isFinite(volumePercent) ||
    volumePercent < 0 ||
    volumePercent > SHORTS_BGM_MAX_VOLUME_PERCENT
  )
    throw new Error(`Shorts 背景配樂音量無效，必須介於 0 到 ${SHORTS_BGM_MAX_VOLUME_PERCENT}%。`);
  if (project && !project.bgmTracks.some((track) => track.id === trackId))
    throw new Error("找不到 Shorts 指定的背景配樂；該曲目可能已從配樂頁移除，請重新選擇。");
  return { trackId, volumePercent: Math.round(volumePercent) };
}
