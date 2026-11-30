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
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

interface Pending {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

const ConfirmContext = createContext<ConfirmFn | undefined>(undefined);

/** Mount once near the app root. Requests made while a dialog is open are queued. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Pending>();
  const queue = useRef<Pending[]>([]);
  const currentRef = useRef<Pending | undefined>(undefined);

  const show = useCallback((next: Pending | undefined) => {
    currentRef.current = next;
    setCurrent(next);
  }, []);

  const confirm = useCallback<ConfirmFn>(
    (options) =>
      new Promise<boolean>((resolve) => {
        const pending = { options, resolve };
        if (currentRef.current) queue.current.push(pending);
        else show(pending);
      }),
    [show],
  );

  const settle = useCallback(
    (value: boolean) => {
      const done = currentRef.current;
      if (!done) return;
      show(queue.current.shift());
      done.resolve(value);
    },
    [show],
  );

  const options = current?.options;
  const danger = options?.tone === "danger";
  const value = useMemo(() => confirm, [confirm]);
  return (
    <ConfirmContext.Provider value={value}>
      {children}
      {options && (
        <Modal
          role="alertdialog"
          size="small"
          nested
          title={options.title}
          onClose={() => settle(false)}
          onEscape={() => settle(false)}
          footer={
            <>
              <SafeDefaultButton type="button" className="btn btn--secondary btn--md" onClick={() => settle(false)}>
                {options.cancelLabel}
              </SafeDefaultButton>
              <button
                type="button"
                className={`btn btn--md ${danger ? "btn--danger ui-confirm__danger" : "btn--primary"}`}
                onClick={() => settle(true)}
              >
                {options.confirmLabel}
              </button>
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
  return useContext(ConfirmContext) ?? declineWithoutProvider;
}
