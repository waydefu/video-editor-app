import type {
  PreviewResolution,
  SubtitleRenderLanguage,
  SubtitleRenderPosition,
  TransitionDurationSec,
} from "../../../shared/domain";
import { outputDimensions } from "../../../shared/render-profile";

export const TRANSITIONS: TransitionDurationSec[] = [0.3, 0.5, 0.7];
export const GIB = 1024 ** 3;

export const RESOLUTIONS: Array<{
  value: PreviewResolution;
  label: string;
  detail: string;
}> = [
  { value: "360P", label: "360p", detail: "640 × 360 · 較快、檔案較小" },
  { value: "480P", label: "480p", detail: "854 × 480 · 畫面較清楚" },
  { value: "720P", label: "720p", detail: "1280 × 720 · HD 預覽" },
  { value: "1080P", label: "1080p", detail: "1920 × 1080 · 建議預設" },
  { value: "1440P", label: "1440p（2K）", detail: "2560 × 1440 · 細節較高" },
  { value: "4K", label: "4K", detail: "3840 × 2160 · 最慢、檔案最大" },
];
export const RESOLUTION_LABELS = Object.fromEntries(
  RESOLUTIONS.map(({ value }) => {
    const dimensions = outputDimensions(value);
    return [value, `${dimensions.width} × ${dimensions.height}`];
  }),
) as Record<PreviewResolution, string>;
export const SUBTITLE_LANGUAGES: Array<{
  value: SubtitleRenderLanguage;
  label: string;
}> = [
  { value: "zh-TW", label: "繁體中文（原文）" },
  { value: "en", label: "English" },
  { value: "zh-CN", label: "简体中文" },
  { value: "ja", label: "日本語" },
  { value: "ko", label: "한국어" },
];
export const SUBTITLE_POSITIONS: Array<{
  value: SubtitleRenderPosition;
  label: string;
}> = [
  { value: "TOP", label: "上方" },
  { value: "MIDDLE", label: "中央" },
  { value: "BOTTOM", label: "下方" },
];
export const DEFAULT_SUBTITLE_STYLE_PROFILE = {
  verticalPositionPercent: 82,
  fontSizePx: 28,
  textColor: "#FFFFFF",
  shadowEnabled: true,
  outlineWidthPx: 2,
} as const;
