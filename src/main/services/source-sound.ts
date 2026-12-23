/** Puts a clip's sound on the clip's own time: silence stands in where it starts late or pauses. */
export const soundOnClipTime = (sampleRate = 48_000): string => `aresample=${sampleRate}:async=1:first_pts=0`;

/** In these containers FFmpeg counts time from the first stream in use, not from the start of the file. */
const COUNTS_FROM_USED_STREAMS = /\.(?:mts|m2ts|ts|mpg|mpeg)$/i;

/** True when a sound-only read has to read the picture along, or it cannot see that the sound starts late. */
export const needsPictureRead = (sourcePath: string): boolean => COUNTS_FROM_USED_STREAMS.test(sourcePath);

/**
 * A second output that uses the picture and writes nothing. Goes after the real output file, on an input without `-vn`.
 * It ends after one frame: a longer one makes FFmpeg read every clip ahead and hold all their sound in memory.
 */
export const pictureReadArguments = (sourcePath: string, inputIndex = 0): string[] =>
  needsPictureRead(sourcePath) ? ["-map", `${inputIndex}:v:0?`, "-c", "copy", "-frames:v", "1", "-f", "null", "-"] : [];

/**
 * Filters that start a short sound at `startMs`. Not `adelay`: it can lose its delay when the whole sound arrives in
 * one piece, and the sound then plays at the start of the film.
 */
export function soundAt(sound: string, startMs: number, rest: string, name: string): string[] {
  const start = Math.max(0, Math.round(startMs));
  if (!start) return [`${sound},${rest}`];
  return [
    `anullsrc=r=48000:cl=stereo:d=${start / 1000}[${name}wait]`,
    `${sound}[${name}sound]`,
    `[${name}wait][${name}sound]concat=n=2:v=0:a=1,${rest}`,
  ];
}
