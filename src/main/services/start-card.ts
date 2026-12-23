import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { MainStartCardLayer, MainStartCardOptions } from "../../shared/domain";
import {
  layoutStartCardLines,
  MAIN_START_FONTS,
  mainStartCardLines,
  splitStartCardRuns,
  START_CARD_CANVAS,
  type StartCardFont,
  type StartCardLayoutLine,
} from "../../shared/main-start-card";
import { asBackgroundChild } from "./child-registry";
import { runProcess } from "./process-runner";
import { escapeFfmpegFilterPath } from "./subtitle-burn-in";
import { sanitizeMainStartCardOptions } from "./user-preferences";

const PREVIEW_TIMEOUT_MS = 20_000;
/**
 * The ass filter leaves the brightness multiplied by the opacity, but a PNG stores it undivided; without this the
 * letters get dark edges. The unpremultiply filter does nothing here: since FFmpeg 8 it wants the frames marked first.
 */
const UNDIVIDED_BRIGHTNESS = "geq=lum='min(235,16+(lum(X,Y)-16)*255/max(1,alpha(X,Y)))':cb=128:cr=128:a='alpha(X,Y)'";

/** What to use instead of a font that is not installed (標楷體 and 新細明體 are an optional part of Windows). */
const FALLBACKS: Partial<Record<StartCardFont, readonly StartCardFont[]>> = {
  KAI: ["JHENGHEI_BOLD", "YAHEI_BOLD", "YAHEI"],
  MING: ["SIMSUN", "JHENGHEI_BOLD", "YAHEI_BOLD", "YAHEI"],
  JHENGHEI_BOLD: ["YAHEI_BOLD", "JHENGHEI", "YAHEI"],
  JHENGHEI: ["YAHEI", "JHENGHEI_BOLD", "YAHEI_BOLD"],
};
const ENGLISH_FALLBACKS: readonly StartCardFont[] = ["SEGOE_UI", "ARIAL"];

/**
 * libass quietly draws another family when one is missing, in a size meant for the missing one, so the replacement
 * is always chosen here.
 */
function installedFont(wanted: StartCardFont, installed: (file: string) => boolean): StartCardFont {
  const found = [wanted, ...(FALLBACKS[wanted] ?? ENGLISH_FALLBACKS)].find((id) =>
    installed(MAIN_START_FONTS[id].file),
  );
  if (!found) throw new Error("找不到可用的 Windows 標題字型，無法產生正片開始提示頁。");
  return found;
}

const inFontFolder = (file: string) => existsSync(path.join(process.env.WINDIR || "C:\\Windows", "Fonts", file));

/** `\{` and `\}` are literal braces; a word joiner keeps `\N` and the like from being read as a command. */
const escapeText = (text: string) => text.replace(/\\/g, "\\\u2060").replace(/\{/g, "\\{").replace(/\}/g, "\\}");

function dialogue(line: StartCardLayoutLine): string {
  const runs = splitStartCardRuns(line.text).map((run) => ({
    text: run.text,
    font: MAIN_START_FONTS[run.english ? line.english : line.chinese],
  }));
  // The line's Chinese font decides the height, so the text does not jump while the user types.
  const baseline = line.centerY + (MAIN_START_FONTS[line.chinese].centerEm ?? 0) * line.size;
  const top = baseline - Math.max(...runs.map(({ font }) => (font.winAscent / font.unitsPerEm) * line.size));
  const text = runs
    .map(({ text: content, font }) => {
      // libass sizes a font by its ascent plus descent, not by its em.
      const size = (line.size * (font.winAscent + font.winDescent)) / font.unitsPerEm;
      return `{\\fn${font.family}\\b${font.bold ? 1 : 0}\\fs${size.toFixed(3)}}${escapeText(content)}`;
    })
    .join("");
  const position = `{\\an8\\pos(${START_CARD_CANVAS.width / 2},${top.toFixed(3)})}`;
  return `Dialogue: 0,0:00:00.00,9:59:59.00,Card,,0,0,0,,${position}${text}`;
}

/** The text of the card as one subtitle file; the output and the preview both draw this. */
export function buildStartCardAss(
  card: MainStartCardOptions,
  installed: (file: string) => boolean = inFontFolder,
): { content: string; substituted: string[] } {
  const substituted = new Set<string>();
  const resolve = (wanted: StartCardFont) => {
    const font = installedFont(wanted, installed);
    if (font !== wanted)
      substituted.add(`這台電腦沒有${MAIN_START_FONTS[wanted].label}，改用${MAIN_START_FONTS[font].label}。`);
    return font;
  };
  const lines = mainStartCardLines(card).map((line) => {
    const runs = splitStartCardRuns(line.text);
    return {
      ...line,
      // A font that draws nothing in this line only needs to be installed for its measurements.
      chinese: runs.some((run) => !run.english) ? resolve(line.chinese) : installedFont(line.chinese, installed),
      english: runs.some((run) => run.english) ? resolve(line.english) : line.english,
    };
  });
  const content = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${START_CARD_CANVAS.width}`,
    `PlayResY: ${START_CARD_CANVAS.height}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "Kerning: yes",
    "",
    "[V4+ Styles]",
    "Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding",
    // White with a hard 4 px shadow, 85% black.
    "Style: Card,Microsoft JhengHei,60,&H00FFFFFF,&H00FFFFFF,&H00000000,&H26000000,0,0,0,0,100,100,0,0,1,0,4,8,0,0,0,1",
    "",
    "[Events]",
    "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text",
    ...layoutStartCardLines(lines, card.lineGap1080p).map(dialogue),
    "",
  ].join("\n");
  return { content, substituted: [...substituted] };
}

export async function writeStartCardAss(filePath: string, content: string): Promise<void> {
  await writeFile(filePath, `\uFEFF${content}`, { encoding: "utf8", flag: "wx" });
}

/** Draws the text of the card on a transparent picture, with the same file and the same FFmpeg as the output. */
export async function renderStartCardLayer(
  card: MainStartCardOptions,
  ffmpeg = process.env.FFMPEG_PATH || "ffmpeg",
): Promise<MainStartCardLayer> {
  const { content, substituted } = buildStartCardAss(card);
  const folder = await mkdtemp(path.join(os.tmpdir(), "start-card-"));
  try {
    const assPath = path.join(folder, "card.ass");
    const picturePath = path.join(folder, "card.png");
    await writeStartCardAss(assPath, content);
    await asBackgroundChild(() =>
      runProcess(
        ffmpeg,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=c=black@0:s=1280x720,format=yuva420p",
          "-vf",
          `ass=filename='${escapeFfmpegFilterPath(assPath)}':alpha=1,${UNDIVIDED_BRIGHTNESS},format=rgba`,
          "-frames:v",
          "1",
          picturePath,
        ],
        undefined,
        { timeoutMs: PREVIEW_TIMEOUT_MS },
      ),
    );
    return { url: `data:image/png;base64,${(await readFile(picturePath)).toString("base64")}`, substituted };
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** For the dialog: values are checked like saved ones, but a line the user has just cleared stays empty. */
export function previewStartCard(card: MainStartCardOptions): Promise<MainStartCardLayer> {
  const checked = sanitizeMainStartCardOptions(card);
  const cleared = (value: unknown) => typeof value !== "string" || !value.trim();
  return renderStartCardLayer({
    ...checked,
    line1: cleared(card.line1) ? "" : checked.line1,
    line2: cleared(card.line2) ? "" : checked.line2,
  });
}
