import { useEffect, useState } from "react";
import type { AppUpdateStatus } from "../../shared/domain";
import { Modal } from "../ui/Modal";
import { SafeDefaultButton } from "./SafeDefaultButton";
import { userErrorMessage } from "../user-error";

interface UpdateCenterProps {
  version?: string;
  /** Controlled dialog visibility, for hosts that open it from their own menu item. */
  open?: boolean;
  onOpenChange?(open: boolean): void;
  /** Render only the dialog; the host supplies the trigger. */
  hideTrigger?: boolean;
  /** Reports whether a newer version is waiting, so the host can badge its trigger. */
  onAvailableChange?(available: boolean): void;
}

export function UpdateCenter({ version, open, onOpenChange, hideTrigger, onAvailableChange }: UpdateCenterProps) {
  const [innerVisible, setInnerVisible] = useState(false);
  const visible = open ?? innerVisible;
  const setVisible = (next: boolean) => {
    onOpenChange?.(next);
    if (open === undefined) setInnerVisible(next);
  };
  const [status, setStatus] = useState<AppUpdateStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    const check = window.sourceApp.checkAppUpdate;
    if (check) {
      setBusy(true);
      void check()
        .then((next) => {
          if (active) setStatus(next);
        })
        .catch((reason: unknown) => {
          if (active) setError(userErrorMessage(reason));
        })
        .finally(() => {
          if (active) setBusy(false);
        });
    }
    return () => {
      active = false;
    };
  }, []);

  const run = async (action: "CHECK" | "DOWNLOAD" | "SHOW" | "RELEASE" | "PREPARE" | "ARM" | "DISARM") => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (action === "CHECK") {
        const next = await window.sourceApp.checkAppUpdate?.();
        if (next) setStatus(next);
      } else if (action === "DOWNLOAD") {
        const next = await window.sourceApp.downloadAppUpdate?.();
        if (next) setStatus(next);
      } else if (action === "PREPARE") {
        const next = await window.sourceApp.prepareAppUpdate?.();
        if (next) setStatus(next);
      } else if (action === "ARM") {
        const next = await window.sourceApp.armAppUpdate?.();
        if (next) setStatus(next);
      } else if (action === "DISARM") {
        const next = await window.sourceApp.disarmAppUpdate?.();
        if (next) setStatus(next);
      } else if (action === "SHOW") await window.sourceApp.showAppUpdateArchive?.();
      else await window.sourceApp.openAppUpdateRelease?.();
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const message = status?.message ?? "尚未檢查更新。";
  const primaryAction = status && ["AVAILABLE", "READY", "PREPARED"].includes(status.state);
  const available = status && ["AVAILABLE", "MANUAL", "READY", "PREPARED", "ARMED"].includes(status.state);
  useEffect(() => {
    onAvailableChange?.(Boolean(available));
  }, [available, onAvailableChange]);
  return (
    <>
      {!hideTrigger && (
        <button
          className="version-pill"
          type="button"
          aria-label={`軟體版本 ${version ?? "讀取中"}`}
          title="軟體版本與更新"
          onClick={() => setVisible(true)}
        >
          版本 v{version ?? "…"}
          {available ? " · 有新版" : ""}
        </button>
      )}
      {visible && (
        <Modal
          size="medium"
          title="版本與更新"
          onClose={() => setVisible(false)}
          onEscape={() => setVisible(false)}
          busy={busy}
          footer={
            <>
              <button
                className="btn btn--secondary btn--md"
                type="button"
                disabled={busy}
                onClick={() => void run("RELEASE")}
              >
                官方發布頁
              </button>
              {status?.state === "READY" && (
                <button
                  className="btn btn--secondary btn--md"
                  type="button"
                  disabled={busy}
                  onClick={() => void run("SHOW")}
                >
                  顯示已驗證套件
                </button>
              )}
              {status?.state === "ARMED" && (
                <button
                  className="btn btn--secondary btn--md"
                  type="button"
                  disabled={busy}
                  onClick={() => void run("DISARM")}
                >
                  取消切換安排
                </button>
              )}
              <button
                className={`btn btn--md ${primaryAction ? "btn--secondary" : "btn--primary"}`}
                type="button"
                disabled={busy}
                onClick={() => void run("CHECK")}
              >
                檢查更新
              </button>
              {status?.state === "AVAILABLE" && (
                <button
                  className="btn btn--primary btn--md"
                  type="button"
                  disabled={busy}
                  onClick={() => void run("DOWNLOAD")}
                >
                  下載已簽署新版
                </button>
              )}
              {status?.state === "READY" && (
                <button
                  className="btn btn--primary btn--md"
                  type="button"
                  disabled={busy}
                  onClick={() => void run("PREPARE")}
                >
                  準備新版並檢查啟動
                </button>
              )}
              {status?.state === "PREPARED" && (
                <button
                  className="btn btn--primary btn--md"
                  type="button"
                  disabled={busy}
                  onClick={() => void run("ARM")}
                >
                  下次正常關閉時切換
                </button>
              )}
            </>
          }
        >
          <div className="update-center-status" aria-live="polite">
            <strong>目前版本 v{version ?? "…"}</strong>
            {status?.latestVersion && <p>正式發布版本 v{status.latestVersion}</p>}
            <p>{busy ? "正在處理更新，請勿關閉程式。" : message}</p>
            {busy && <progress aria-label="更新作業進行中" />}
            {error && <p role="alert">{error}</p>}
          </div>
          <p className="update-center-note">
            新版會解壓至獨立目錄並以隔離資料測試啟動。請先保存所有編輯，完成轉檔與上傳，再正常關閉舊版切換。
            舊程式保留；若新版已修改資料格式，不能保證直接降版相容。
          </p>
        </Modal>
      )}
    </>
  );
}
