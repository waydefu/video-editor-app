import type { RenderResumeOffer } from "../../../shared/domain";
import { userErrorMessage } from "../../user-error";

export * from "../../../shared/render-request";

export function resourceWarningPrompt(warnings: readonly string[]): string {
  return [
    "目前系統資源有以下提醒：",
    "",
    ...warnings.map((warning) => `• ${warning}`),
    "",
    "可以繼續轉檔，也可以先返回並關閉其他大型程式。",
  ].join("\n");
}

export function remoteWarningPrompt(warnings: readonly string[]): string {
  return [
    "遠端開始仍會執行最新系統預檢。當前有以下提醒：",
    ...warnings.map((item) => `• ${item}`),
    "",
    "仍要準備給手機啟動嗎？",
  ].join("\n");
}

/** Shown after a cancel that kept finished segments, so the user knows both how to continue and how to free disk. */
export function cancelledWithProgressMessage(offer: RenderResumeOffer): string {
  return `已取消輸出，並保留 ${offer.completedSegmentCount} 個完成片段。可按「從上次進度繼續」；不需要時按「捨棄舊進度」釋放磁碟空間。`;
}

/** A new job replaces the unfinished one when the picture differs, so ask before its finished segments are lost. */
export function replaceResumePrompt(offer: RenderResumeOffer): string {
  return [
    `上次的輸出還沒完成，已保留 ${offer.completedSegmentCount} 個片段。`,
    "剪輯內容和輸出設定都沒改時，這次會自動沿用這些片段。",
    "如果有改，舊片段會被刪除，從頭開始轉檔。",
  ].join("\n");
}

/** Maps a render rejection to the user-facing message; cancellation gets a friendly note. */
export function renderFailureMessage(reason: unknown): { message: string; cancelled: boolean } {
  const message = userErrorMessage(reason);
  const cancelled = message.includes("取消");
  return { message: cancelled ? "已取消輸出；未留下不完整的輸出檔。" : message, cancelled };
}
