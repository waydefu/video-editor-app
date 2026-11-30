import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { SafeDefaultButton } from "../components/SafeDefaultButton";
import { Modal } from "./Modal";

export interface ConfirmOptions {
  title: string;
  message: ReactNode;
  /** Explicit verb for the confirming button, e.g. 繼續轉檔、移除. */
  confirmLabel: string;
  /** Explicit verb for the safe button, e.g. 先返回、保留. */
  cancelLabel: string;
  /** danger = destructive action (red confirm button). */
  tone?: "default" | "danger";
  /** Optional third button (rightmost, primary), used by `useConfirmChoice` for 保存並繼續. */
  alternateLabel?: string;
}

export type ConfirmChoice = "cancel" | "confirm" | "alternate";
export type ConfirmChoiceFn = (options: ConfirmOptions) => Promise<ConfirmChoice>;

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

interface Pending {
  opener: HTMLElement | undefined;
  options: ConfirmOptions;
  resolve: (value: ConfirmChoice) => void;
}

const ConfirmContext = createContext<{ confirm: ConfirmFn; choose: ConfirmChoiceFn } | undefined>(undefined);

/** Mount once near the app root. Requests made while a dialog is open are queued. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Pending>();
  const queue = useRef<Pending[]>([]);
  const currentRef = useRef<Pending | undefined>(undefined);

  const show = useCallback((next: Pending | undefined) => {
    currentRef.current = next;
    setCurrent(next);
  }, []);

  const choose = useCallback<ConfirmChoiceFn>(
    (options) =>
      new Promise<ConfirmChoice>((resolve) => {
        const active = document.activeElement;
        const pending = {
          options,
          resolve,
          opener: active instanceof HTMLElement && active !== document.body ? active : undefined,
        };
        if (currentRef.current) queue.current.push(pending);
        else show(pending);
      }),
    [show],
  );
  const confirm = useCallback<ConfirmFn>((options) => choose(options).then((choice) => choice === "confirm"), [choose]);

  const settle = useCallback(
    (value: ConfirmChoice) => {
      const done = currentRef.current;
      if (!done) return;
      const next = queue.current.shift();
      show(next);
      done.resolve(value);
      // SafeDefaultButton steals focus on open, so useModalFocus may remember the wrong opener.
      if (!next) window.setTimeout(() => done.opener?.isConnected && done.opener.focus(), 0);
    },
    [show],
  );

  const options = current?.options;
  const danger = options?.tone === "danger";
  const value = useMemo(() => ({ confirm, choose }), [confirm, choose]);
  return (
    <ConfirmContext.Provider value={value}>
      {children}
      {options && (
        <Modal
          role="alertdialog"
          size="small"
          nested
          title={options.title}
          onClose={() => settle("cancel")}
          onEscape={() => settle("cancel")}
          footer={
            <>
              <SafeDefaultButton type="button" className="btn btn--secondary btn--md" onClick={() => settle("cancel")}>
                {options.cancelLabel}
              </SafeDefaultButton>
              <button
                type="button"
                className={`btn btn--md ${danger ? (options.alternateLabel ? "btn--danger" : "btn--danger ui-confirm__danger") : options.alternateLabel ? "btn--secondary" : "btn--primary"}`}
                onClick={() => settle("confirm")}
              >
                {options.confirmLabel}
              </button>
              {options.alternateLabel && (
                <button type="button" className="btn btn--md btn--primary" onClick={() => settle("alternate")}>
                  {options.alternateLabel}
                </button>
              )}
            </>
          }
        >
          <div className="ui-confirm__message">{options.message}</div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}

let warnedMissingProvider = false;
/** Without a provider nothing can be shown, so the safe answer is "no" (never confirm silently). */
const declineWithoutProvider: ConfirmFn = async (options) => {
  if (!warnedMissingProvider) {
    warnedMissingProvider = true;
    console.warn(`useConfirm: no <ConfirmProvider> is mounted; declining "${options.title}".`);
  }
  return false;
};

export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext)?.confirm ?? declineWithoutProvider;
}

/** Three-way variant: cancel / confirm / alternate (e.g. 返回編輯 / 放棄並繼續 / 保存並繼續). */
export function useConfirmChoice(): ConfirmChoiceFn {
  return useContext(ConfirmContext)?.choose ?? (async () => "cancel");
}
