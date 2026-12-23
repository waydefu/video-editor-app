import { useEffect, useState } from "react";
import type { AppUpdateStatus } from "../../shared/domain";
import { Modal } from "../ui/Modal";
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

  const run = async (
    action: "CHECK" | "DOWNLOAD" | "SHOW" | "RELEASE" | "PREPARE" | "ARM" | "DISARM" | "RESTART" | "APPLY",
  ) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (action === "CHECK") {
        const next = await window.sourceApp.checkAppUpdate?.();
        if (next) setStatus(next);
      } else if (action === "DOWNLOAD") {
        const downloaded = await window.sourceApp.downloadAppUpdate?.();
        if (downloaded) setStatus(downloaded);
        // One press is enough; when the computer is busy, preparing waits for the next one.
        const next = downloaded?.state === "READY" ? await window.sourceApp.prepareAppUpdate?.() : undefined;
        if (next) setStatus(next);
      } else if (action === "PREPARE") {
        const next = await window.sourceApp.prepareAppUpdate?.();
        if (next) setStatus(next);
      } else if (action === "APPLY") {
        await window.sourceApp.applyAppUpdatePage?.();
      } else if (action === "RESTART") {
        const next = await window.sourceApp.armAppUpdate?.();
        if (next) setStatus(next);
        // The usual way to close, so unsaved work and running jobs are still asked about.
        window.close();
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
              {status?.state === "READY" && status.completePackage && (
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
                  下載並準備更新
                </button>
              )}
              {status?.state === "READY" && (
                <button
                  className="btn btn--primary btn--md"
                  type="button"
                  disabled={busy}
                  onClick={() => void run("PREPARE")}
                >
                  準備新版
                </button>
              )}
              {status?.state === "PREPARED" && (
                <>
                  <button
                    className="btn btn--secondary btn--md"
                    type="button"
                    disabled={busy}
                    onClick={() => void run("ARM")}
                  >
                    關閉時再更新
                  </button>
                  <button
                    className="btn btn--primary btn--md"
                    type="button"
                    disabled={busy}
                    onClick={() => void run(status.withoutRestart ? "APPLY" : "RESTART")}
                  >
                    {status.withoutRestart ? "立即套用，不用重新啟動" : "重新啟動並更新"}
                  </button>
                </>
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
            新版會放在獨立位置，先用空白資料試開，成功才會切換。更新前請先存好正在編輯的字幕，並等轉檔與上傳完成。
            之後從原來的捷徑開啟也會是新版；新版打不開時會自動改回舊版。
          </p>
        </Modal>
      )}
    </>
  );
}
