import { useEffect, type RefObject } from 'react';

/**
 * While `open`, a press outside `holder` or the Escape key calls `close`.
 * Escape stops here, so it closes the list on top and nothing else: not the
 * panel behind it, and not a dialog that came up over it (05-interactions.md:
 * one thing per press). Focus goes back to the button that opened the list.
 */
export function useDismiss(
  open: boolean,
  close: () => void,
  holder: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!open) return;
    const press = (event: PointerEvent) => {
      if (!holder.current?.contains(event.target as Node)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // "Immediate": other Escape listeners on the window itself don't run either.
      event.stopImmediatePropagation();
      close();
      holder.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus();
    };
    window.addEventListener('pointerdown', press);
    // Capture: before the app's own Escape handling on the window.
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', press);
      window.removeEventListener('keydown', key, true);
    };
  }, [open, close, holder]);
}
