import { useEffect, useState } from "react";
import type { RemoteRenderControlState, RemoteControlStatus } from "../../shared/domain";
import { formatBytes, formatRenderClock } from "../format";
import { AgentControlSection } from "./AgentControlSection";
import { SafeDefaultButton } from "./SafeDefaultButton";
import { userErrorMessage } from "../user-error";

const RENDER_STATE_LABELS: Record<RemoteRenderControlState, string> = {
  IDLE: "待命",
  PREPARED: "已準備",
  PREFLIGHT: "檢查中",
  RUNNING: "輸出中",
  PAUSING: "正在暫停",
  PAUSED: "已暫停",
  COMPLETED: "已完成",
  FAILED: "輸出失敗",
  CANCELLED: "已取消",
};

export function RemoteControlModal({ onClose }: { onClose(): void }) {
  const [status, setStatus] = useState<RemoteControlStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    void window.sourceApp
      .getRemoteControlStatus?.()
      .then(setStatus)
      .catch((reason) => setError(userErrorMessage(reason)));
    const offStatus = window.sourceApp.onRemoteControlStatus?.(setStatus);
    return () => offStatus?.();
  }, []);

  const run = async (operation: "ENABLE" | "DISABLE" | "ROTATE" | "REMEMBER" | "FORGET") => {
    setBusy(true);
    setError(undefined);
    try {
      const next =
        operation === "ENABLE"
          ? await window.sourceApp.enableRemoteControl?.()
          : operation === "DISABLE"
            ? await window.sourceApp.disableRemoteControl?.()
            : operation === "ROTATE"
              ? await window.sourceApp.rotateRemotePairing?.()
              : await window.sourceApp.setRemoteControlRemember?.(operation === "REMEMBER");
      if (next) setStatus(next);
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const render = status?.render;
  return (
    <div className="modal-backdrop remote-control-backdrop" role="presentation">
      <section className="modal remote-control-modal" role="dialog" aria-modal="true" aria-labelledby="remote-title">
        <header className="modal-header">
          <div>
            <span className="eyebrow">手機與 AI 代理</span>
            <h2 id="remote-title">遠端控制</h2>
          </div>
          <SafeDefaultButton type="button" className="icon-button" onClick={onClose} aria-label="關閉遠端控制設定">
            ×
          </SafeDefaultButton>
        </header>
        <div className="editor-modal-body">
          <div className="remote-security-note">
            <strong>手機：剪輯、看預覽、開始和控制輸出</strong>
            <p>
              在家用同一個 Wi-Fi；外出時兩邊都開 Tailscale。不開放到網際網路，手機也看不到這台電腦的資料夾。QR Code
              十分鐘內有效、只能用一次。第一次啟動時 Windows
              防火牆可能會詢問，請只允許私人網路。家用網路的連線沒有加密， 請不要在公共 Wi-Fi 使用。
            </p>
          </div>
          {!status?.enabled ? (
            <div className="remote-disabled-state">
              <p>啟動後用手機相機掃 QR Code。手機斷線不會中斷電腦上的輸出。</p>
              <button className="primary-button" type="button" disabled={busy} onClick={() => void run("ENABLE")}>
                {busy ? "正在啟動…" : "啟動手機遠端控制"}
              </button>
            </div>
          ) : (
            <>
              <div className="remote-pairing-grid">
                <div className="remote-qr-card">
                  {status.qrDataUrl ? (
                    <>
                      <img src={status.qrDataUrl} alt="手機配對 QR Code" />
                      {status.outsideQrDataUrl && (
                        <>
                          <small>在家：手機和電腦連同一個 Wi-Fi 時掃上面這個</small>
                          <img src={status.outsideQrDataUrl} alt="外出用 Tailscale 配對 QR Code" />
                          <small>外出：手機已開啟 Tailscale 時掃這個</small>
                        </>
                      )}
                    </>
                  ) : (
                    <div className="remote-paired">
                      此 QR Code 已使用
                      <br />
                      如需連線另一支手機，請重新產生。
                    </div>
                  )}
                </div>
                <div className="remote-addresses">
                  <strong>手機連結</strong>
                  {(status.addresses.length ? status.addresses : ["127.0.0.1"]).map((address) => (
                    <code key={address}>
                      http://{address}:{status.port}
                    </code>
                  ))}
                  {status.pairingExpiresAt && status.qrDataUrl && (
                    <small>QR 有效至 {new Date(status.pairingExpiresAt).toLocaleTimeString("zh-TW")}</small>
                  )}
                  <button className="secondary-button" type="button" disabled={busy} onClick={() => void run("ROTATE")}>
                    重新產生一次性 QR
                  </button>
                  <button className="danger-button" type="button" disabled={busy} onClick={() => void run("DISABLE")}>
                    停止遠端控制
                  </button>
                </div>
              </div>
              <label className="agent-control-switch">
                <input
                  type="checkbox"
                  checked={status.remember}
                  disabled={busy}
                  onChange={(event) => void run(event.target.checked ? "REMEMBER" : "FORGET")}
                />
                <span>
                  <strong>記住手機，開啟 App 時自動啟動</strong>
                  <small>
                    之後配對的手機 30
                    天內不用再掃，網址也固定，可以加入書籤。切換後請重新掃描；關閉或停止遠端控制會忘記所有手機。
                  </small>
                </span>
              </label>
              {render && (
                <section className="remote-pc-snapshot">
                  <div>
                    <strong>{render.projectName}</strong>
                    <span>{RENDER_STATE_LABELS[render.state]}</span>
                  </div>
                  <progress max="100" value={render.progressPercent} />
                  <div className="remote-pc-metrics">
                    <span>
                      進度 <b>{Math.round(render.progressPercent)}%</b>
                    </span>
                    <span>
                      已耗時{" "}
                      <b>{render.attemptElapsedMs === undefined ? "—" : formatRenderClock(render.attemptElapsedMs)}</b>
                    </span>
                    <span>
                      目前階段預估剩餘{" "}
                      <b>
                        {render.estimatedRemainingMs === undefined
                          ? "—"
                          : formatRenderClock(render.estimatedRemainingMs)}
                      </b>
                    </span>
                    <span>
                      RAM 可用{" "}
                      <b>{render.ramAvailableBytes === undefined ? "—" : formatBytes(render.ramAvailableBytes)}</b>
                    </span>
                  </div>
                  {render.pauseDetail && <p className="notice warning">{render.pauseDetail}</p>}
                </section>
              )}
            </>
          )}
          {error && <div className="notice error">{error}</div>}
          <AgentControlSection />
        </div>
      </section>
    </div>
  );
}
