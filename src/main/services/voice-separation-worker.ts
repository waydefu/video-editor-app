import { open } from "node:fs/promises";

/** Runs in its own process: separation is one long native call that would freeze the app, and it frees its memory on exit. */
export interface VoiceSeparationJob {
  runtimePath: string;
  vocalsModel: string;
  accompanimentModel: string;
  /** Raw 44.1 kHz stereo 32-bit float samples, interleaved. */
  inputPath: string;
  outputPath: string;
  /** Share of the voice that is taken away, 0–1. */
  removeShare: number;
  threads: number;
}

export const SEPARATION_SAMPLE_RATE = 44_100;
const FRAME_BYTES = 8;

export type SeparateVoice = (left: Float32Array, right: Float32Array) => [Float32Array, Float32Array];

/**
 * Subtracts the separated voice from the original, so everything the model does not take for a voice stays untouched.
 * The model is wrong near the ends of what it is given: every part gets extra sound (or silence) on both sides, and
 * neighbouring parts are cross-faded.
 */
export async function reduceVoice(
  job: Pick<VoiceSeparationJob, "inputPath" | "outputPath" | "removeShare">,
  separate: SeparateVoice,
  onProgress: (share: number) => void,
  { partFrames, fadeFrames, marginFrames } = {
    partFrames: 30 * SEPARATION_SAMPLE_RATE,
    fadeFrames: SEPARATION_SAMPLE_RATE / 2,
    marginFrames: SEPARATION_SAMPLE_RATE,
  },
): Promise<void> {
  const input = await open(job.inputPath, "r");
  const output = await open(job.outputPath, "wx");
  try {
    const total = Math.floor((await input.stat()).size / FRAME_BYTES);
    const read = async (start: number, frames: number): Promise<[Float32Array, Float32Array]> => {
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      const from = Math.max(0, start);
      const count = Math.max(0, Math.min(total, start + frames) - from);
      const samples = new Float32Array(count * 2);
      const bytes = Buffer.from(samples.buffer);
      for (let done = 0; done < bytes.length;) {
        const { bytesRead } = await input.read(bytes, done, bytes.length - done, from * FRAME_BYTES + done);
        if (!bytesRead) throw new Error("讀取暫存聲音時檔案提早結束。");
        done += bytesRead;
      }
      for (let frame = 0; frame < count; frame += 1) {
        left[from - start + frame] = samples[frame * 2];
        right[from - start + frame] = samples[frame * 2 + 1];
      }
      return [left, right];
    };
    // The end of the previous part's voice, fading out below the next part.
    let tail: [Float32Array, Float32Array] | undefined;
    for (let start = 0; start < total; start += partFrames) {
      const frames = Math.min(partFrames, total - start);
      const isLast = start + frames >= total;
      const [left, right] = await read(start - marginFrames, frames + fadeFrames + 2 * marginFrames);
      const voice = separate(left, right);
      const mixed = new Float32Array(frames * 2);
      for (const [channel, original] of [left, right].entries()) {
        for (let frame = 0; frame < frames; frame += 1) {
          const own = voice[channel][marginFrames + frame] ?? 0;
          const weight = tail && frame < fadeFrames ? frame / fadeFrames : 1;
          const heard = weight === 1 ? own : own * weight + tail![channel][frame] * (1 - weight);
          mixed[frame * 2 + channel] = original[marginFrames + frame] - job.removeShare * heard;
        }
      }
      await output.writeFile(Buffer.from(mixed.buffer));
      tail = isLast
        ? undefined
        : (voice.map((samples) => samples.slice(marginFrames + frames, marginFrames + frames + fadeFrames)) as [
            Float32Array,
            Float32Array,
          ]);
      onProgress((start + frames) / total);
    }
  } finally {
    await input.close();
    await output.close();
  }
}

async function main(job: VoiceSeparationJob): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const runtime = require(job.runtimePath);
  const separator = new runtime.OfflineSourceSeparation({
    model: {
      spleeter: { vocals: job.vocalsModel, accompaniment: job.accompanimentModel },
      numThreads: job.threads,
      provider: "cpu",
    },
  });
  await reduceVoice(
    job,
    (left, right) => {
      const result = separator.process({
        samples: [left, right],
        sampleRate: SEPARATION_SAMPLE_RATE,
        // Electron does not allow native memory to be shared with JavaScript.
        enableExternalBuffer: false,
      });
      if (result.sampleRate !== SEPARATION_SAMPLE_RATE) throw new Error("模型回傳的取樣率不符。");
      return result.stems[0];
    },
    (share) => process.stdout.write(`${share.toFixed(4)}\n`),
  );
}

if (require.main === module)
  void main(JSON.parse(process.argv[2]) as VoiceSeparationJob).catch((error: unknown) => {
    // The caller shows the last line, so that is the reason and not the end of a stack.
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${error instanceof Error ? error.stack : ""}\n${reason.trim().split(/\r?\n/)[0]}\n`);
    process.exitCode = 1;
  });
