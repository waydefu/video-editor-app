import { useRef, useState } from "react";
import type { RenderDiagnosticLogSnapshot, RenderDiagnosticOutcome } from "../../shared/domain";
import { formatDate } from "../format";

const OUTCOMES: Record<RenderDiagnosticOutcome, { label: string; tone: string }> = {
  COMPLETED: { label: "已完成", tone: " is-ok" },
  FAILED: { label: "失敗", tone: " is-bad" },
  PAUSED: { label: "磁碟空間不足，已暫停", tone: " is-warn" },
  UNFINISHED: { label: "尚未完成（進行中、已取消或中斷）", tone: "" },
};

const EVENT_LABELS: Record<string, string | undefined> = {
  RENDER_STARTED: "開始轉檔",
  RESUME_STARTED: "從舊進度繼續轉檔",
  RENDER_COMPLETED: "轉檔完成",
  RENDER_CANCELLED: "使用者取消，只輸出已轉好的開頭",
  RENDER_FAILED: "轉檔失敗",
  RENDER_PAUSED_DISK_SPACE: "磁碟空間不足，已暫停",
  RENDER_RAW_ERROR: "原始錯誤訊息",
  SEGMENT_FAILED: "片段轉檔失敗",
  SINGLE_PASS_PLAN: "分段計畫",
  SINGLE_PASS_SEGMENT_FINISHED: "片段完成",
  HARDWARE_DECODE_FALLBACK: "硬體解碼失敗，改用 CPU",
  ADAPTIVE_WAVE_STARTED: "開始一批片段",
  ADAPTIVE_WAVE_COMPLETED: "完成一批片段",
  VIDEO_BASE_MASTER_CHECKPOINTED: "畫面母檔已保存",
  FFMPEG_COMMAND: "執行 FFmpeg",
  DEPENDENCY_GC: "清理用完的暫存片段",
  RECOVERABLE_PARTIAL_PROBE_FAILED: "未完成的檔案無法檢查",
  FUTURE_WORK_ROOT_SWITCHED: "改用另一個暫存位置",
  COMPLETED_SEGMENTS_REMAPPED: "已重新對應完成的片段",
  MANUAL_MOVE_SCAN_COMPLETED: "已檢查手動搬移的片段",
  COMPLETED_ARTIFACTS_MIGRATED_CHECKPOINTED: "已把完成的片段搬到其他暫存位置",
  RECOVERY_TEMP_LOCATION_AUTHORIZED: "已加入新的暫存位置",
  RESUME_PROJECT_HASH_UNKNOWN_SELECTIVE_VALIDATION: "專案有變動，逐段檢查可沿用的片段",
  V079_RECOVERY_IMPORTED_COPY_ON_WRITE: "已匯入舊版續轉進度",
  V082_RESUME_MIGRATION_COPY_CREATED: "已匯入舊版續轉進度",
  "[RESUME] SEARCHING_RELOCATED_ARTIFACTS": "尋找被搬移的片段",
  "[RESUME] VERIFYING_MOVED_ARTIFACTS": "檢查被搬移的片段",
};

/** Read-only view of the log of the last render job; it is read only when the user opens it. */
export function RenderDiagnosticLogPanel() {
  const [snapshot, setSnapshot] = useState<RenderDiagnosticLogSnapshot>();
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const loading = useRef(false);

  const load = async () => {
    if (loading.current) return;
    loading.current = true;
    setStatus("loading");
    try {
      setSnapshot(await window.sourceApp.getLatestConcatDiagnosticLog?.());
      setStatus("ready");
    } catch {
      setSnapshot(undefined);
      setStatus("error");
    } finally {
      loading.current = false;
    }
  };

  return (
    <details
      className="render-diagnostic-log"
      onToggle={(event) => {
        if (event.currentTarget.open) void load();
      }}
    >
      <summary>最近一次轉檔診斷紀錄</summary>
      <div className="render-diagnostic-log__body">
        <div className="render-diagnostic-log__bar">
          {snapshot && (
            <>
              <span className={`output-chip${OUTCOMES[snapshot.outcome].tone}`}>
                {OUTCOMES[snapshot.outcome].label}
              </span>
              <span>最後更新：{formatDate(snapshot.updatedAt)}</span>
            </>
          )}
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={status === "loading"}
            onClick={() => void load()}
          >
            {status === "loading" ? "讀取中…" : "重新讀取"}
          </button>
        </div>
        {status === "error" && <p role="status">無法讀取轉檔診斷紀錄，請按「重新讀取」再試。</p>}
        {status === "ready" && !snapshot && <p role="status">尚無轉檔診斷紀錄。</p>}
        {snapshot && (
          <>
            <p>
              新的在上，共 {snapshot.totalEvents} 筆
              {snapshot.events.length < snapshot.totalEvents && `，只顯示最新 ${snapshot.events.length} 筆`}
              {snapshot.hiddenEvents > 0 && `；另有 ${snapshot.hiddenEvents} 筆資源監測紀錄未顯示`}。
            </p>
            <ol tabIndex={0} aria-label="轉檔診斷事件">
              {snapshot.events
                .map((item, index) => (
                  <li key={`${item.at}-${index}`}>
                    <time dateTime={item.at}>{formatDate(item.at)}</time>
                    <strong title={item.event}>{EVENT_LABELS[item.event] ?? item.event}</strong>
                    {item.detail && <code>{item.detail}</code>}
                  </li>
                ))
                .reverse()}
            </ol>
            <p className="render-diagnostic-log__file">紀錄檔：{snapshot.fileName}</p>
          </>
        )}
      </div>
    </details>
  );
}
