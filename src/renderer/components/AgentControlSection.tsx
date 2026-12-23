import { useEffect, useState } from "react";
import type { AgentControlStatus } from "../../shared/domain";
import { userErrorMessage } from "../user-error";

/** Switch, setup text and recent activity for agents on this computer (command line and MCP). */
export function AgentControlSection() {
  const [status, setStatus] = useState<AgentControlStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void window.sourceApp
      .getAgentControlStatus?.()
      .then(setStatus)
      .catch((reason: unknown) => setError(userErrorMessage(reason)));
    const off = window.sourceApp.onAgentControlStatus?.(setStatus);
    return () => off?.();
  }, []);

  if (!status) return error ? <div className="notice error">{error}</div> : null;

  const toggle = async (enabled: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await window.sourceApp.setAgentControlEnabled?.(enabled);
      if (next) setStatus(next);
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(status.mcpConfig);
      setCopied(true);
    } catch (reason) {
      setError(userErrorMessage(reason));
    }
  };

  return (
    <section className="agent-control" aria-labelledby="agent-control-title">
      <h3 id="agent-control-title">這台電腦上的 AI 代理</h3>
      <label className="agent-control-switch">
        <input
          type="checkbox"
          checked={status.enabled}
          disabled={busy}
          onChange={(event) => void toggle(event.target.checked)}
        />
        <span>
          <strong>讓這台電腦的 AI 代理操作</strong>
          <small>
            Claude 等代理可以匯入、剪輯、調整順序和輸出。修改會立刻出現在畫面上，也都能復原。只有這台電腦連得到。
          </small>
        </span>
      </label>
      {status.enabled && (
        <div className="agent-control-setup">
          <button className="secondary-button" type="button" onClick={() => void copy()}>
            {copied ? "已複製" : "複製 MCP 設定"}
          </button>
          <small>貼到代理程式的 MCP 設定檔。用命令列的話，執行檔在：</small>
          <code>{status.launcherPath}</code>
        </div>
      )}
      {status.recent.length > 0 && (
        <ul className="agent-control-recent" aria-label="最近的外部操作">
          {status.recent.slice(0, 5).map((item, index) => (
            <li key={`${item.at}:${index}`}>
              <time dateTime={item.at}>{new Date(item.at).toLocaleTimeString("zh-TW")}</time>{" "}
              {item.caller === "PHONE" ? "手機" : "代理"}：{item.title}
              {item.error && <span className="agent-control-failed">（沒有完成：{item.error}）</span>}
            </li>
          ))}
        </ul>
      )}
      {error && <div className="notice error">{error}</div>}
    </section>
  );
}
