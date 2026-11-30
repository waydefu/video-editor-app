import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { activeModal } from "../modal-focus";

export type ModalSize = "small" | "medium" | "sheet";

export interface ModalProps {
  /** Heading text; also the accessible name of the dialog unless `ariaLabel` is given. */
  title: ReactNode;
  /** Overrides the accessible name when it must differ from the visible heading. */
  ariaLabel?: string;
  /** small 480px, medium 720px, sheet = full-height work page (100vw-48 x 100vh-48). */
  size?: ModalSize;
  /** Fixed region below the scrolling body (primary action goes on the right). */
  footer?: ReactNode;
  /** Extra header content placed before the close button (counters, status chips). */
  headerExtra?: ReactNode;
  /** Small line under the title (file name, duration...). Rendered separately from the title. */
  subtitle?: ReactNode;
  /** Close button handler. Omit to render no close button. */
  onClose?: () => void;
  /** Opt-in Esc handling. Only the top-most modal handles it, and never while `busy`. */
  onEscape?: () => void;
  /** Blocks Esc while work that must not be interrupted runs. */
  busy?: boolean;
  /** Disables the close button (for example while a save is in flight). */
  closeDisabled?: boolean;
  role?: "dialog" | "alertdialog";
  /** Raises the backdrop above another modal (dialogs opened from a dialog). */
  nested?: boolean;
  className?: string;
  bodyClassName?: string;
  closeLabel?: string;
  closeTitle?: string;
  children: ReactNode;
}

/**
 * Shared dialog frame. Rendered through a portal into document.body so no
 * ancestor with backdrop-filter/transform can become the containing block of
 * the fixed backdrop. Header and footer are fixed; only the body scrolls.
 * Focus trap and focus return come from the app-wide `useModalFocus` hook,
 * which watches for `[role="dialog"][aria-modal="true"]` in the document.
 */
export function Modal({
  title,
  ariaLabel,
  size = "medium",
  footer,
  headerExtra,
  subtitle,
  onClose,
  onEscape,
  busy = false,
  closeDisabled = false,
  role = "dialog",
  nested = false,
  className,
  bodyClassName,
  closeLabel = "關閉",
  closeTitle,
  children,
}: ModalProps) {
  const titleId = useId();
  const ref = useRef<HTMLElement>(null);
  const escapeRef = useRef({ onEscape, busy });
  escapeRef.current = { onEscape, busy };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const current = escapeRef.current;
      if (!current.onEscape || current.busy) return;
      // Only the top-most dialog in the document reacts.
      if (activeModal() !== ref.current) return;
      event.preventDefault();
      current.onEscape();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return createPortal(
    <div className={`ui-modal-backdrop${nested ? " ui-modal-backdrop--nested" : ""}`} role="presentation">
      <section
        ref={ref}
        className={`ui-modal ui-modal--${size}${className ? ` ${className}` : ""}`}
        role={role}
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : titleId}
      >
        <header className="ui-modal__header">
          <div className="ui-modal__heading">
            <h2 id={titleId}>{title}</h2>
            {subtitle && <div className="ui-modal__subtitle">{subtitle}</div>}
          </div>
          {headerExtra && <div className="ui-modal__header-extra">{headerExtra}</div>}
          {onClose && (
            <button
              type="button"
              className="btn btn--quiet btn--icon ui-modal__close"
              aria-label={closeLabel}
              title={closeTitle ?? closeLabel}
              disabled={closeDisabled}
              onClick={onClose}
            >
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          )}
        </header>
        <div className={`ui-modal__body${bodyClassName ? ` ${bodyClassName}` : ""}`}>{children}</div>
        {footer && <footer className="ui-modal__footer">{footer}</footer>}
      </section>
    </div>,
    document.body,
  );
}
