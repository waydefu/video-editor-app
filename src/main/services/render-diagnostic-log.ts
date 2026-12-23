import { createReadStream } from "node:fs";
import { appendFile, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import type {
  RenderDiagnosticLogEvent,
  RenderDiagnosticLogSnapshot,
  RenderDiagnosticOutcome,
} from "../../shared/domain";

const LOG_SUFFIX = ".diagnostics.ndjson";
const FINISHED_LOG_SUFFIX = `.completed${LOG_SUFFIX}`;
const KEPT_FINISHED_LOGS = 10;
const DEFAULT_MAX_EVENTS = 200;
const MAX_DETAIL_CHARS = 280;
const MAX_ERROR_DETAIL_CHARS = 1_000;
/** What is kept from the start of a longer error; the rest is its end, where FFmpeg gives the reason. */
const ERROR_HEAD_CHARS = 300;

/** Repeating measurements: thousands per job, they would push every real event out of the list. */
const NOISE_EVENTS = new Set(["RUNTIME_RESOURCE", "DISK_USAGE", "ADAPTIVE_PAUSED", "WAITING_FOR_MEMORY"]);

const OUTCOME_BY_EVENT: Record<string, RenderDiagnosticOutcome | undefined> = {
  RENDER_STARTED: "UNFINISHED",
  RESUME_STARTED: "UNFINISHED",
  RENDER_CANCELLED: "UNFINISHED",
  RENDER_COMPLETED: "COMPLETED",
  RENDER_FAILED: "FAILED",
  RENDER_PAUSED_DISK_SPACE: "PAUSED",
};

/** Reduces every absolute path inside a text to its last name; the Windows account folder is never named. Drives stay. */
export function shortenPaths(text: string): string {
  return (
    text
      // A path that ends at the account folder has the user's name as its last part.
      .replace(/(?<![A-Za-z])[A-Za-z]\\*:[\\/]+Users[\\/]+[^\\/:*?"<>|\r\n]+([\\/]?)/gi, (match, rest: string) =>
        rest ? match : "…",
      )
      // "C\:/" is how a path is written inside an FFmpeg filter.
      .replace(
        /(?:(?<![A-Za-z])[A-Za-z]\\*:[\\/]+|(?<![\\/:])[\\/]{2,})(?:[^\\/:*?"<>|\s][^\\/:*?"<>|\r\n]*[\\/]+)+/g,
        "",
      )
  );
}

function shortenPathsDeep(value: unknown): unknown {
  if (typeof value === "string") return shortenPaths(value);
  if (Array.isArray(value)) return value.map(shortenPathsDeep);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shortenPathsDeep(item)]));
  return value;
}

function summarizeDetail(record: Record<string, unknown>): string {
  // `args` is the complete FFmpeg command line: private paths and nothing readable.
  const { at: _at, event: _event, checkpointId: _checkpointId, args: _args, ...rest } = record;
  const shortened = shortenPathsDeep(rest) as Record<string, unknown>;
  const json = JSON.stringify(shortened);
  if (json === "{}") return "";
  const isError = typeof shortened.error === "string";
  const limit = isError ? MAX_ERROR_DETAIL_CHARS : MAX_DETAIL_CHARS;
  if (json.length <= limit) return json;
  const error = JSON.stringify(shortened.error);
  if (isError && error.length > limit - ERROR_HEAD_CHARS)
    return `${json.slice(0, ERROR_HEAD_CHARS)}…${error.slice(ERROR_HEAD_CHARS - limit)}`;
  return `${json.slice(0, limit)}…`;
}

function parseLine(line: string): (Record<string, unknown> & { at: string; event: string }) | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    // The app may have stopped in the middle of the last line.
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  return typeof record.at === "string" && typeof record.event === "string"
    ? (record as Record<string, unknown> & { at: string; event: string })
    : undefined;
}

/** The log files of the folder, newest first. */
async function listLogs(root: string, suffix: string): Promise<{ name: string; filePath: string; mtimeMs: number }[]> {
  const names = (await readdir(root).catch(() => [])).filter((name) => name.endsWith(suffix));
  const files = await Promise.all(
    names.map(async (name) => {
      const filePath = path.join(root, name);
      const info = await stat(filePath).catch(() => undefined);
      return info?.isFile() ? [{ name, filePath, mtimeMs: info.mtimeMs }] : [];
    }),
  );
  return files.flat().sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/** Read-only: finds the log of the last job in the render-state folder and returns its latest real events. */
export async function readLatestRenderDiagnosticLog(
  root: string,
  maxEvents = DEFAULT_MAX_EVENTS,
): Promise<RenderDiagnosticLogSnapshot | undefined> {
  for (const log of await listLogs(root, LOG_SUFFIX)) {
    const latest: (Record<string, unknown> & { at: string; event: string })[] = [];
    let totalEvents = 0;
    let hiddenEvents = 0;
    let outcome: RenderDiagnosticOutcome = "UNFINISHED";
    // Logs of long jobs reach several MB, so they are never held in memory as a whole.
    const lines = createInterface({ input: createReadStream(log.filePath, "utf8"), crlfDelay: Infinity });
    for await (const line of lines) {
      const record = parseLine(line);
      if (!record) continue;
      if (NOISE_EVENTS.has(record.event)) {
        hiddenEvents += 1;
        continue;
      }
      totalEvents += 1;
      outcome = OUTCOME_BY_EVENT[record.event] ?? outcome;
      latest.push(record);
      if (latest.length > maxEvents) latest.shift();
    }
    // A late measurement can recreate the file of a finished job; it says nothing about that job.
    if (!totalEvents) continue;
    return {
      fileName: log.name,
      updatedAt: new Date(log.mtimeMs).toISOString(),
      outcome,
      totalEvents,
      hiddenEvents,
      events: latest.map((record): RenderDiagnosticLogEvent => ({
        at: record.at,
        event: record.event,
        detail: summarizeDetail(record),
      })),
    };
  }
  return undefined;
}

/**
 * Closes the log of a finished job and keeps it under its own name, so the job's clean-up does not delete it.
 * Only the oldest of these files are removed; logs of failed or paused jobs are never touched here.
 */
export async function keepFinishedDiagnosticLog(
  root: string,
  logPath: string,
  checkpointId: string,
  outcome: "COMPLETED" | "CANCELLED",
): Promise<void> {
  // The path comes from a saved record: only the file this job must have written may be moved.
  if (path.relative(path.resolve(root), path.resolve(logPath)) !== `${checkpointId}${LOG_SUFFIX}`) return;
  await appendFile(
    logPath,
    `${JSON.stringify({ at: new Date().toISOString(), checkpointId, event: `RENDER_${outcome}` })}\n`,
    "utf8",
  );
  await rename(logPath, path.join(root, `${checkpointId}${FINISHED_LOG_SUFFIX}`));
  const outdated = (await listLogs(root, FINISHED_LOG_SUFFIX)).slice(KEPT_FINISHED_LOGS);
  await Promise.all(outdated.map((log) => rm(log.filePath, { force: true }).catch(() => undefined)));
}
