import { ChevronDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export type MenuEntry =
  | {
      kind?: "item";
      id: string;
      label: string;
      icon?: ReactNode;
      /** Display-only key hint (e.g. "Ctrl+S"); the binding itself lives elsewhere. */
      shortcut?: string;
      /** Short secondary text on the right, e.g. a current value. */
      hint?: string;
      disabled?: boolean;
      title?: string;
      onSelect(): void;
    }
  | { kind: "separator"; id: string }
  | { kind: "header"; id: string; content: ReactNode };

export interface MenuButtonProps {
  /** Visible trigger text. With `iconOnly` it is kept for assistive tech only. */
  label: string;
  items: MenuEntry[];
  icon?: ReactNode;
  iconOnly?: boolean;
  /** Visually hide the label below the 1280px breakpoint (icon + tooltip only). */
  collapseLabel?: boolean;
  caret?: boolean;
  title?: string;
  disabled?: boolean;
  align?: "start" | "end";
  triggerClassName?: string;
  menuClassName?: string;
  /** Controlled mode: the parent owns `open` (e.g. so it can close the menu with other views). */
  open?: boolean;
  onOpenChange?(open: boolean): void;
}

interface Position {
  top: number;
  left?: number;
  right?: number;
}

const MENU_GAP = 6;

type MenuItemEntry = Extract<MenuEntry, { onSelect(): void }>;

function isItem(entry: MenuEntry): entry is MenuItemEntry {
  return entry.kind === undefined || entry.kind === "item";
}

/**
 * Accessible menu button (WAI-ARIA menu button pattern). The popup is rendered
 * in a portal on <body> so no ancestor (sticky bars, overflow, filters) can
 * clip or re-anchor it. Enter/Space/ArrowDown open on the first item, ArrowUp
 * on the last; Esc closes and returns focus to the trigger.
 */
export function MenuButton({
  label,
  items,
  icon,
  iconOnly = false,
  collapseLabel = false,
  caret = true,
  title,
  disabled,
  align = "start",
  triggerClassName = "btn btn--quiet btn--md",
  menuClassName,
  open: controlledOpen,
  onOpenChange,
}: MenuButtonProps) {
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusTarget = useRef<"first" | "last">("first");
  const typeahead = useRef({ text: "", timer: 0 });
  const [innerOpen, setInnerOpen] = useState(false);
  const [position, setPosition] = useState<Position>();
  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : innerOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      onOpenChange?.(next);
      if (!controlled) setInnerOpen(next);
    },
    [controlled, onOpenChange],
  );

  const close = useCallback(
    (returnFocus: boolean) => {
      setOpen(false);
      if (returnFocus) triggerRef.current?.focus();
    },
    [setOpen],
  );

  const menuItems = useCallback(
    () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []),
    [],
  );

  // Place the popup under the trigger (it is hidden until measured).
  useLayoutEffect(() => {
    if (!open) {
      setPosition(undefined);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition(
      align === "end"
        ? { top: rect.bottom + MENU_GAP, right: Math.max(8, document.documentElement.clientWidth - rect.right) }
        : { top: rect.bottom + MENU_GAP, left: Math.max(8, rect.left) },
    );
  }, [open, align]);

  // Once visible, move focus into the menu.
  useLayoutEffect(() => {
    if (!open || !position) return;
    const entries = menuItems();
    (focusTarget.current === "last" ? entries.at(-1) : entries[0])?.focus({ preventScroll: true });
  }, [open, position, menuItems]);

  // Click outside / resize / scroll elsewhere dismiss the popup.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, setOpen]);

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focusTarget.current = event.key === "ArrowUp" ? "last" : "first";
      if (open) {
        const entries = menuItems();
        (event.key === "ArrowUp" ? entries.at(-1) : entries[0])?.focus();
      } else setOpen(true);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  };

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const entries = menuItems();
    const index = entries.indexOf(document.activeElement as HTMLElement);
    const focusAt = (next: number) => entries[(next + entries.length) % entries.length]?.focus();
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusAt(index + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        focusAt(index < 0 ? -1 : index - 1);
        break;
      case "Home":
        event.preventDefault();
        focusAt(0);
        break;
      case "End":
        event.preventDefault();
        focusAt(-1);
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        close(true);
        break;
      case "Tab":
        // Focus goes back to the trigger first, so Tab then moves on from there and the menu never traps focus.
        close(true);
        break;
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== " ") {
          window.clearTimeout(typeahead.current.timer);
          typeahead.current.text += event.key.toLowerCase();
          typeahead.current.timer = window.setTimeout(() => (typeahead.current.text = ""), 600);
          const from = Math.max(index, 0);
          const ordered = [...entries.slice(from + 1), ...entries.slice(0, from + 1)];
          ordered.find((entry) => entry.textContent?.trim().toLowerCase().startsWith(typeahead.current.text))?.focus();
        }
    }
  };

  const style: CSSProperties = position
    ? { top: position.top, left: position.left, right: position.right }
    : { visibility: "hidden" };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`${triggerClassName}${open ? " is-open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={iconOnly ? label : undefined}
        title={title ?? (iconOnly ? label : undefined)}
        disabled={disabled}
        onClick={() => {
          focusTarget.current = "first";
          setOpen(!open);
        }}
        onKeyDown={onTriggerKeyDown}
      >
        {icon}
        {!iconOnly && (
          <span className={collapseLabel ? "menu-trigger-label collapse-label" : "menu-trigger-label"}>{label}</span>
        )}
        {caret && !iconOnly && <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            className={`menu-popover${menuClassName ? ` ${menuClassName}` : ""}`}
            role="menu"
            aria-label={label}
            style={style}
            onKeyDown={onMenuKeyDown}
          >
            {items.map((entry) => {
              if (entry.kind === "separator") return <div key={entry.id} className="menu-separator" role="separator" />;
              if (entry.kind === "header")
                return (
                  <div key={entry.id} className="menu-header" role="presentation">
                    {entry.content}
                  </div>
                );
              if (!isItem(entry)) return null;
              return (
                <button
                  key={entry.id}
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  tabIndex={-1}
                  disabled={entry.disabled}
                  title={entry.title}
                  aria-keyshortcuts={entry.shortcut?.replace("Ctrl", "Control")}
                  onClick={() => {
                    close(true);
                    entry.onSelect();
                  }}
                >
                  {entry.icon && <span className="menu-item-icon">{entry.icon}</span>}
                  <span className="menu-item-label">{entry.label}</span>
                  {entry.hint && <span className="menu-item-hint">{entry.hint}</span>}
                  {entry.shortcut && (
                    <kbd className="menu-item-shortcut" aria-hidden="true">
                      {entry.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
