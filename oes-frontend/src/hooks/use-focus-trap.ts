import { type RefObject, useEffect, useRef } from 'react';

import { KEYS } from '@/constants/keyboard';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Returns the keyboard-focusable descendants of `container`, in DOM order. */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => !element.hasAttribute('inert') && element.getClientRects().length > 0,
  );
}

interface FocusTrapOptions {
  /** Element to focus on activation; defaults to the first focusable child. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Called when Escape is pressed inside the trap. */
  onEscape?: () => void;
}

/**
 * Keeps Tab focus inside `containerRef` while `active`, closes on Escape, and returns
 * focus to the previously focused element on deactivation. Used by Modal and Drawer.
 */
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  { initialFocusRef, onEscape }: FocusTrapOptions = {},
): void {
  // Hold the latest callback in a ref so an inline onEscape does not re-run the trap
  // (which would steal focus back to the initial element on every render).
  const onEscapeRef = useRef(onEscape);
  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    const container = containerRef.current;
    if (!active || !container) return undefined;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const initial = initialFocusRef?.current ?? getFocusableElements(container)[0] ?? container;
    initial.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      const handleEscape = onEscapeRef.current;
      if (event.key === KEYS.ESCAPE && handleEscape) {
        event.stopPropagation();
        handleEscape();
        return;
      }
      if (event.key !== KEYS.TAB) return;
      const focusable = getFocusableElements(container);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    container.addEventListener('keydown', onKeyDown);
    return () => {
      container.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus();
    };
  }, [active, containerRef, initialFocusRef]);
}
