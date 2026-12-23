import { runProcess } from "./process-runner";

/** The names that FFmpeg's scale filter can convert from. */
const CONVERTIBLE = new Set(["bt709", "fcc", "bt470bg", "smpte170m", "smpte240m", "bt2020nc", "gbr"]);

/**
 * The colour space of a video's pixels, or undefined when the file does not say. The decoded picture is asked first,
 * then the file: FFmpeg does not pass the file's own label on to HEVC and VP9 pictures.
 */
export async function readColorSpace(sourcePath: string, signal?: AbortSignal): Promise<string | undefined> {
  const { stdout } = await runProcess(
    process.env.FFPROBE_PATH || "ffprobe",
    [
      ...["-v", "error", "-select_streams", "v:0", "-read_intervals", "%+#1", "-of", "json"],
      ...["-show_entries", "frame=color_space,pix_fmt:stream=color_space", sourcePath],
    ],
    signal,
  );
  const read = JSON.parse(stdout) as {
    frames?: { color_space?: string; pix_fmt?: string }[];
    streams?: { color_space?: string }[];
  };
  const picture = read.frames?.[0];
  const named = [picture?.color_space, read.streams?.[0]?.color_space].find((name) => name && name !== "unknown");
  const name =
    named ?? (/^(0?rgb|0?bgr|gbr|[ar]gb|abgr|x2rgb|x2bgr|pal8)/.test(picture?.pix_fmt ?? "") ? "gbr" : undefined);
  return name && CONVERTIBLE.has(name) ? name : undefined;
}
