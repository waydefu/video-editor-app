import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { voiceModelProblem, type VoiceModelStatus } from "../../shared/domain";
import { ProcessFailure, runProcess } from "./process-runner";
import { isEnospcError } from "./render-disk-space";
import { SEPARATION_SAMPLE_RATE, type VoiceSeparationJob } from "./voice-separation-worker";

/** Part of every key of a saved file with AI-lowered voices: raise it when the model or the mixing changes. */
export const AI_VOICE_VERSION = 1;

const MODEL_FOLDER = "spleeter-2stems-fp16";
/** Spleeter 2 stems (Deezer), converted for sherpa-onnx. Pinned to one revision; the hash decides, not the host. */
const MODEL_URL =
  "https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/93ba771920ade509f8cbd6825b1a90856c797e08/";
export const VOICE_MODEL_FILES = [
  {
    name: "vocals.fp16.onnx",
    bytes: 19_681_017,
    sha256: "24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668",
  },
  {
    name: "accompaniment.fp16.onnx",
    bytes: 19_681_024,
    sha256: "d14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0",
  },
];
const DOWNLOAD_STALL_MS = 60_000;

export interface VoiceClip {
  sourcePath: string;
  startMs: number;
  durationMs: number;
}

/** Lowers voices with a local source-separation model. Nothing is sent anywhere; only the model itself is downloaded. */
export class VoiceSeparation {
  private download?: Promise<void>;
  private received = 0;
  private error?: string;
  /** The folder whose files were compared with their hashes since the app started. */
  private verifiedFolder?: string;

  constructor(
    private readonly options: {
      /** Holds `node_modules/sherpa-onnx-node`. */
      runtimeRoots: string[];
      /** The first one receives downloads; the others are only read. */
      modelRoots: string[];
      ffmpegExecutable?: string;
      fetcher?: typeof fetch;
      files?: typeof VOICE_MODEL_FILES;
      workerPath?: string;
    },
  ) {}

  private get files() {
    return this.options.files ?? VOICE_MODEL_FILES;
  }

  private async runtimePath(): Promise<string | undefined> {
    for (const root of this.options.runtimeRoots) {
      const file = path.join(root, "node_modules", "sherpa-onnx-node", "sherpa-onnx.js");
      if ((await stat(file).catch(() => undefined))?.isFile()) return file;
    }
    return undefined;
  }

  private async modelFolder(): Promise<string | undefined> {
    for (const root of this.options.modelRoots) {
      const folder = path.join(root, MODEL_FOLDER);
      const sizes = await Promise.all(
        this.files.map((file) =>
          stat(path.join(folder, file.name)).then(
            (item) => item.size === file.bytes,
            () => false,
          ),
        ),
      );
      if (sizes.every(Boolean)) return folder;
    }
    return undefined;
  }

  async status(): Promise<VoiceModelStatus> {
    const totalBytes = this.files.reduce((sum, file) => sum + file.bytes, 0);
    const base = { totalBytes, receivedBytes: this.received, ...(this.error ? { error: this.error } : {}) };
    if (!(await this.runtimePath())) return { ...base, state: "UNSUPPORTED" };
    if (this.download) return { ...base, state: "DOWNLOADING" };
    return { ...base, state: (await this.modelFolder()) ? "READY" : "NOT_INSTALLED" };
  }

  async install(): Promise<VoiceModelStatus> {
    const { state } = await this.status();
    // Checked last: two clicks may both have been told that it is not installed.
    if (state === "NOT_INSTALLED" && !this.download) {
      this.error = undefined;
      this.received = 0;
      this.download = this.fetchModel()
        .catch((error: unknown) => {
          this.error = error instanceof Error ? error.message : String(error);
        })
        .finally(() => {
          this.download = undefined;
        });
    }
    return this.status();
  }

  private async fetchModel(): Promise<void> {
    const folder = path.join(this.options.modelRoots[0], MODEL_FOLDER);
    await mkdir(folder, { recursive: true });
    for (const file of this.files) {
      const target = path.join(folder, file.name);
      const partial = `${target}.partial`;
      const controller = new AbortController();
      let stalled = setTimeout(() => controller.abort(), DOWNLOAD_STALL_MS);
      const output = await open(partial, "w");
      try {
        const response = await (this.options.fetcher ?? fetch)(MODEL_URL + file.name, { signal: controller.signal });
        if (!response.ok || !response.body) throw new Error(`模型下載失敗（HTTP ${response.status}），請稍後再試。`);
        const hash = createHash("sha256");
        let bytes = 0;
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          clearTimeout(stalled);
          stalled = setTimeout(() => controller.abort(), DOWNLOAD_STALL_MS);
          bytes += chunk.byteLength;
          if (bytes > file.bytes) break;
          hash.update(chunk);
          await output.writeFile(chunk);
          this.received += chunk.byteLength;
        }
        if (bytes !== file.bytes || hash.digest("hex") !== file.sha256)
          throw new Error("下載的模型檔不完整或內容不符，已刪除。請再試一次。");
        await output.sync();
        await output.close();
        await rename(partial, target);
      } catch (error) {
        await output.close().catch(() => undefined);
        await rm(partial, { force: true });
        if (controller.signal.aborted) throw new Error("模型下載太久沒有回應，請檢查網路後再試。", { cause: error });
        if (error instanceof TypeError) throw new Error("無法連線下載模型，請檢查網路後再試。", { cause: error });
        throw error;
      } finally {
        clearTimeout(stalled);
      }
    }
  }

  async assertReady(): Promise<void> {
    const problem = voiceModelProblem(await this.status());
    if (problem) throw new Error(problem);
    await this.verifyModel();
  }

  /** A file damaged after its download keeps its size. Deleting it brings the download button back. */
  private async verifyModel(): Promise<void> {
    const folder = await this.modelFolder();
    if (!folder || folder === this.verifiedFolder) return;
    for (const file of this.files) {
      const target = path.join(folder, file.name);
      const hash = createHash("sha256");
      await pipeline(createReadStream(target), hash);
      if (hash.digest("hex") === file.sha256) continue;
      await rm(target, { force: true });
      throw new Error("AI 降低人聲的模型檔已損壞，請在「人聲／突發聲音保護」重新下載，或改用一般壓低方式。");
    }
    this.verifiedFolder = folder;
  }

  /** Writes the clip's sound with its voices `reductionDb` lower. The file lasts exactly as long as the clip. */
  async reduce(
    clip: VoiceClip,
    reductionDb: number,
    outputPath: string,
    signal?: AbortSignal,
    onProgress: (share: number) => void = () => undefined,
  ): Promise<void> {
    await this.assertReady();
    const folder = (await this.modelFolder())!;
    const ffmpeg = this.options.ffmpegExecutable ?? process.env.FFMPEG_PATH ?? "ffmpeg";
    const inputPath = `${outputPath}.original.f32`;
    const reducedPath = `${outputPath}.reduced.f32`;
    const partialPath = `${outputPath}.partial.wv`;
    const raw = ["-f", "f32le", "-ar", String(SEPARATION_SAMPLE_RATE), "-ac", "2"];
    const common = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y"];
    try {
      await Promise.all([inputPath, reducedPath, partialPath].map((file) => rm(file, { force: true })));
      const seconds = (clip.durationMs / 1000).toFixed(6);
      const range = ["-ss", (clip.startMs / 1000).toFixed(6), "-t", seconds];
      // Raw samples have no timestamps: silence stands in where the sound starts late, pauses or ends early.
      const wholeClip = `aresample=${SEPARATION_SAMPLE_RATE}:async=1:first_pts=0,apad,atrim=duration=${seconds}`;
      // In a transport stream FFmpeg counts from the first stream in use, so the picture has to be read along.
      const readPicture = /\.(?:mts|m2ts|ts)$/i.test(clip.sourcePath);
      const picture = readPicture ? ["-map", "0:v:0?", "-c", "copy", "-f", "null", "-"] : [];
      const input = [...range, ...(readPicture ? [] : ["-vn"]), "-i", clip.sourcePath];
      await runProcess(
        ffmpeg,
        [...common, ...input, "-map", "0:a:0", "-af", wholeClip, ...raw, inputPath, ...picture],
        signal,
      );
      const job: VoiceSeparationJob = {
        runtimePath: (await this.runtimePath())!,
        vocalsModel: path.join(folder, this.files[0].name),
        accompanimentModel: path.join(folder, this.files[1].name),
        inputPath,
        outputPath: reducedPath,
        removeShare: 1 - 10 ** (-reductionDb / 20),
        // More threads are not faster on a 4-core computer and would slow down everything else.
        threads: 2,
      };
      await runProcess(
        process.execPath,
        [this.options.workerPath ?? path.join(__dirname, "voice-separation-worker.js"), JSON.stringify(job)],
        signal,
        {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
          onStdout: (chunk) => {
            const share = Number(chunk.trim().split("\n").at(-1));
            if (Number.isFinite(share)) onProgress(share);
          },
        },
      );
      // WavPack keeps 32-bit float samples, so sound above full scale still reaches the limiter unclipped.
      await runProcess(ffmpeg, [...common, ...raw, "-i", reducedPath, "-c:a", "wavpack", partialPath], signal);
      await rename(partialPath, outputPath);
    } catch (error) {
      if (!(error instanceof ProcessFailure)) throw error;
      const reason = error.stderr.trim().split("\n").at(-1) || error.message;
      // The render pauses, and can go on later, only when it can see that the disk is full.
      const diskFull = isEnospcError(new Error(error.stderr)) && !isEnospcError(new Error(reason));
      throw new Error(`AI 降低人聲失敗：${reason}${diskFull ? "（ENOSPC: no space left on device）" : ""}`, {
        cause: error,
      });
    } finally {
      await Promise.all([inputPath, reducedPath, partialPath].map((file) => rm(file, { force: true })));
    }
  }
}
