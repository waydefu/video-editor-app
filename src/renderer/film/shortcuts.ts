import { activeModal } from "../modal-focus";

const TYPING = "input:not([type='range']), select, textarea, [contenteditable='true'], [role='menu']";

/**
 * The control that got the focus from a mouse click. The space bar presses a button that was reached with the keyboard,
 * but after clicking one (分割, a clip on the timeline) it plays the film instead of pressing that button again.
 * Asked when the focus arrives: the first key press already turns the browser's focus ring on.
 */
let clicked: EventTarget | null = null;
document.addEventListener("focusin", (event) => {
  clicked = event.target instanceof Element && !event.target.matches(":focus-visible") ? event.target : null;
});

/** The plain key of a playback or editing shortcut; undefined while the user is typing or a dialog is open. */
export function shortcutKey(event: KeyboardEvent): string | undefined {
  if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented || activeModal()) return undefined;
  const target = event.target instanceof Element ? event.target : undefined;
  if (target?.closest(TYPING)) return undefined;
  const button = target?.closest("button, a");
  if (event.key === " " && button && button !== clicked) return undefined;
  return event.key.toLowerCase();
}
