import { useState } from "react";
import type { ConcatRenderResult } from "../../../shared/domain";

/** Opens the finished MP4 in a publishing platform's upload flow (Chrome drag-and-drop / Bilibili / TikTok). */
export function usePlatformHandoff(result: ConcatRenderResult | undefined) {
  const [outputOpenError, setOutputOpenError] = useState<string>();
  const [platformHandoffBusy, setPlatformHandoffBusy] = useState<"YOUTUBE" | "BILIBILI" | "TIKTOK">();
  const [platformHandoffNotice, setPlatformHandoffNotice] = useState<string>();

  const openPlatformHandoff = async (platform: "BILIBILI" | "TIKTOK") => {
    if (!result) return;
    setPlatformHandoffBusy(platform);
    setOutputOpenError(undefined);
    setPlatformHandoffNotice(undefined);
    try {
      setPlatformHandoffNotice((await window.sourceApp.openPlatformUpload(result.jobId, platform)).message);
    } catch (reason) {
      setOutputOpenError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPlatformHandoffBusy(undefined);
    }
  };

  const openYoutubeChromeHandoff = async () => {
    if (!result || !window.sourceApp.prepareYoutubeChromeHandoff) return;
    setPlatformHandoffBusy("YOUTUBE");
    setOutputOpenError(undefined);
    setPlatformHandoffNotice(undefined);
    try {
      setPlatformHandoffNotice((await window.sourceApp.prepareYoutubeChromeHandoff(result.jobId)).message);
    } catch (reason) {
      setOutputOpenError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPlatformHandoffBusy(undefined);
    }
  };

  return {
    outputOpenError,
    setOutputOpenError,
    platformHandoffBusy,
    platformHandoffNotice,
    openPlatformHandoff,
    openYoutubeChromeHandoff,
  };
}
