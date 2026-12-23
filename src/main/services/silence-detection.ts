import type { SourceAsset } from "../../shared/domain";
import { scaledJobTimeoutMs } from "./job-timeout";
import { runProcess } from "./process-runner";
import { pictureReadArguments, soundOnClipTime } from "./source-sound";
import { TaskPool } from "./task-pool";

const SILENCE_ANALYZER_VERSION = "clip-volume-v2";
const SILENCE_MAX_VOLUME_THRESHOLD_DB = -50;

export type SilenceProcessRunner = typeof runProcess;

export interface SilenceDetector {
  isSilent(asset: SourceAsset, startMs: number, durationMs: number, signal?: AbortSignal): Promise<boolean>;
}

export function parseMaximumVolumeDb(stderr: string): number | undefined {
  const matches = [...stderr.matchAll(/max_volume:\s*(-?inf|-?\d+(?:\.\d+)?)\s*dB/gi)];
  const raw = matches.at(-1)?.[1]?.toLowerCase();
  if (!raw) return undefined;
  if (raw === "-inf") return Number.NEGATIVE_INFINITY;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

const SILENCE_CACHE_LIMIT = 500;

interface InflightMeasurement {
  promise: Promise<boolean>;
  controller: AbortController;
  waiters: number;
}

function abortError(): DOMException {
  return new DOMException("工作已取消。", "AbortError");
}

/** Exact selected-range acoustic check. It never writes to the source file. */
export class ClipSilenceDetector implements SilenceDetector {
  /** Resolved results only, bounded LRU (Map keeps insertion order; hits are re-inserted). */
  private readonly results = new Map<string, boolean>();
  /** Shared measurements keyed like results; removed as soon as they settle. */
  private readonly inflight = new Map<string, InflightMeasurement>();
  private readonly pool = new TaskPool(2);

  constructor(
    private readonly ffmpegExecutable = process.env.FFMPEG_PATH || "ffmpeg",
    private readonly runner: SilenceProcessRunner = runProcess,
    private readonly thresholdDb = SILENCE_MAX_VOLUME_THRESHOLD_DB,
  ) {}

  async isSilent(asset: SourceAsset, startMs: number, durationMs: number, signal?: AbortSignal): Promise<boolean> {
    if (asset.kind !== "VIDEO") return false;
    if (!asset.mediaInfo?.audioCodec) return true;
    if (signal?.aborted) throw abortError();
    const normalizedStartMs = Math.max(0, Math.round(startMs));
    const normalizedDurationMs = Math.max(100, Math.round(durationMs));
    const key = [
      SILENCE_ANALYZER_VERSION,
      asset.previewCacheKey,
      normalizedStartMs,
      normalizedDurationMs,
      this.thresholdDb,
    ].join(":");
    const cached = this.results.get(key);
    if (cached !== undefined) {
      this.results.delete(key);
      this.results.set(key, cached);
      return cached;
    }
    let entry = this.inflight.get(key);
    if (!entry) {
      // The shared measurement runs under its own controller so one caller's cancel
      // cannot reject the others; it aborts only when every waiter has aborted.
      const controller = new AbortController();
      const created: InflightMeasurement = {
        controller,
        waiters: 0,
        promise: this.pool.run(
          () => this.measure(asset, normalizedStartMs, normalizedDurationMs, controller.signal),
          controller.signal,
        ),
      };
      entry = created;
      this.inflight.set(key, created);
      created.promise.then(
        (value) => {
          if (this.inflight.get(key) === created) this.inflight.delete(key);
          this.results.set(key, value);
          while (this.results.size > SILENCE_CACHE_LIMIT) this.results.delete(this.results.keys().next().value!);
        },
        () => {
          // Failed or aborted measurements are never cached.
          if (this.inflight.get(key) === created) this.inflight.delete(key);
        },
      );
    }
    return this.wait(entry, signal);
  }

  private wait(entry: InflightMeasurement, signal?: AbortSignal): Promise<boolean> {
    entry.waiters += 1;
    return new Promise<boolean>((resolve, reject) => {
      let settled = false;
      const release = () => {
        if (settled) return false;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        entry.waiters -= 1;
        return true;
      };
      const onAbort = () => {
        if (!release()) return;
        if (entry.waiters <= 0) entry.controller.abort();
        reject(abortError());
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      entry.promise.then(
        (value) => {
          if (release()) resolve(value);
        },
        (error) => {
          if (release()) reject(error);
        },
      );
    });
  }

  private async measure(asset: SourceAsset, startMs: number, durationMs: number, signal?: AbortSignal) {
    const nullOutput = process.platform === "win32" ? "NUL" : "/dev/null";
    const seconds = (durationMs / 1000).toFixed(3);
    const { stderr } = await this.runner(
      this.ffmpegExecutable,
      [
        "-hide_banner",
        "-nostdin",
        "-loglevel",
        "info",
        "-ss",
        (startMs / 1000).toFixed(3),
        "-t",
        seconds,
        "-i",
        asset.sourcePath,
        "-map",
        "0:a:0",
        "-af",
        `${soundOnClipTime()},apad,atrim=duration=${seconds},volumedetect`,
        "-f",
        "null",
        nullOutput,
        ...pictureReadArguments(asset.sourcePath),
      ],
      signal,
      { timeoutMs: scaledJobTimeoutMs(durationMs) },
    );
    const maximumDb = parseMaximumVolumeDb(stderr);
    if (maximumDb === undefined)
      throw new Error(`無法判斷「${asset.fileName}」所選片段是否無聲；已停止自動套用配樂，請檢查音軌。`);
    return maximumDb <= this.thresholdDb;
  }
}
