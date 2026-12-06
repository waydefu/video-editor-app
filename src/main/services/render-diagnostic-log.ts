import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { RenderDiagnosticLogEvent, RenderDiagnosticLogSnapshot } from "../../shared/domain";

export const RENDER_DIAGNOSTIC_LOG_SUFFIX = ".diagnostics.ndjson";
const DEFAULT_MAX_EVENTS = 200;
const MAX_DETAIL_CHARS = 280;

function summarizeDetail(record: Record<string, unknown>): string {
  const { at: _at, event: _event, checkpointId: _checkpointId, ...rest } = record;
  const json = JSON.stringify(rest);
  if (!json || json === "{}") return "";
  return json.length > MAX_DETAIL_CHARS ? `${json.slice(0, MAX_DETAIL_CHARS)}…` : json;
}

export function parseRenderDiagnosticLine(line: string): RenderDiagnosticLogEvent | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  if (typeof record.at !== "string" || typeof record.event !== "string") return undefined;
  return {
    at: record.at,
    event: record.event,
    ...(typeof record.checkpointId === "string" ? { checkpointId: record.checkpointId } : {}),
    detail: summarizeDetail(record),
  };
}

/**
 * Reads the most recently modified render diagnostic log under the render-state root.
 * Read-only: it never creates, rewrites or deletes checkpoint or log files.
 */
export async function readLatestRenderDiagnosticLog(
  renderStateRoot: string,
  maxEvents = DEFAULT_MAX_EVENTS,
): Promise<RenderDiagnosticLogSnapshot | undefined> {
  let names: string[];
  try {
    names = await readdir(renderStateRoot);
  } catch {
    return undefined;
  }
  const candidates = names.filter((name) => name.endsWith(RENDER_DIAGNOSTIC_LOG_SUFFIX));
  if (candidates.length === 0) return undefined;

  const stats = await Promise.all(
    candidates.map(async (name) => {
      const filePath = path.join(renderStateRoot, name);
      try {
        const info = await stat(filePath);
        return info.isFile() ? { name, filePath, mtimeMs: info.mtimeMs } : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  const latest = stats
    .filter((item): item is { name: string; filePath: string; mtimeMs: number } => Boolean(item))
    .sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
  if (!latest) return undefined;

  const text = await readFile(latest.filePath, "utf8");
  const events = text
    .split(/\r?\n/)
    .map(parseRenderDiagnosticLine)
    .filter((event): event is RenderDiagnosticLogEvent => Boolean(event));

  return {
    fileName: latest.name,
    filePath: latest.filePath,
    updatedAt: new Date(latest.mtimeMs).toISOString(),
    totalEvents: events.length,
    events: events.slice(-Math.max(1, maxEvents)),
  };
}
