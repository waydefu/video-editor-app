import { useCallback, useEffect, useState } from "react";
import type { RenderDiagnosticLogSnapshot } from "../../shared/domain";

function formatLogTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-TW", { hour12: false });
}

/**
 * Read-only view of the most recent render diagnostic log (the NDJSON file the render pipeline writes).
 * It opens expanded so the latest render evidence is visible every time the app starts.
 */
export function RenderDiagnosticLogPanel() {
  const [snapshot, setSnapshot] = useState<RenderDiagnosticLogSnapshot | undefined>();
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable" | "error">("loading");

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const next = await window.sourceApp.getLatestConcatDiagnosticLog?.();
      setSnapshot(next);
      setStatus(next ? "ready" : "unavailable");
    } catch {
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <details className="render-diagnostic-log" open>
      <summary>
        <span>最近一次轉檔診斷紀錄</span>
        {snapshot && (
          <small>
            {snapshot.totalEvents} 筆事件 · {formatLogTime(snapshot.updatedAt)}
          </small>
        )}
      </summary>
      <div className="render-diagnostic-log-body">
        <div className="render-diagnostic-log-toolbar">
          <button
            type="button"
            className="secondary-button"
            onClick={() => void load()}
            disabled={status === "loading"}
          >
            {status === "loading" ? "讀取中…" : "重新讀取"}
          </button>
          {snapshot && <code title={snapshot.filePath}>{snapshot.fileName}</code>}
        </div>
        {status === "unavailable" && <p>尚無轉檔診斷紀錄。</p>}
        {status === "error" && <p role="alert">無法讀取轉檔診斷紀錄。</p>}
        {snapshot && snapshot.events.length > 0 && (
          <ol className="render-diagnostic-log-events">
            {snapshot.events.map((item, index) => (
              <li key={`${item.at}-${index}`}>
                <time dateTime={item.at}>{formatLogTime(item.at)}</time>
                <strong>{item.event}</strong>
                {item.detail && <small>{item.detail}</small>}
              </li>
            ))}
          </ol>
        )}
      </div>
    </details>
  );
}
