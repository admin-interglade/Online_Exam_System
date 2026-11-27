import { type KeyboardEvent } from 'react';

import { KEYS } from '@/constants/keyboard';

/** Attribute that marks an element as a stop in a roving keyboard group. */
export const ROVING_ITEM_ATTRIBUTE = 'data-roving-item';

interface RovingNavigationOptions {
  orientation?: 'horizontal' | 'vertical';
  /** Wrap from last to first and vice versa. */
  loop?: boolean;
  /** Called with the newly focused element, e.g. to activate a tab. */
  onNavigate?: (element: HTMLElement) => void;
}

/**
 * Returns a keydown handler for a container that moves focus between descendants marked
 * with `data-roving-item` using arrow keys, Home and End. Disabled items are skipped.
 * Used by Tabs and Accordion.
 */
export function useRovingNavigation({
  orientation = 'horizontal',
  loop = true,
  onNavigate,
}: RovingNavigationOptions = {}): (event: KeyboardEvent<HTMLElement>) => void {
  const previousKey = orientation === 'horizontal' ? KEYS.ARROW_LEFT : KEYS.ARROW_UP;
  const nextKey = orientation === 'horizontal' ? KEYS.ARROW_RIGHT : KEYS.ARROW_DOWN;

  return (event) => {
    const { key } = event;
    const handledKeys: string[] = [previousKey, nextKey, KEYS.HOME, KEYS.END];
    if (!handledKeys.includes(key)) return;

    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(`[${ROVING_ITEM_ATTRIBUTE}]`),
    ).filter(
      (item) => !item.hasAttribute('disabled') && item.getAttribute('aria-disabled') !== 'true',
    );
    if (items.length === 0) return;

    const currentIndex = items.findIndex((item) => item === document.activeElement);
    const lastIndex = items.length - 1;
    let nextIndex = currentIndex;

    if (key === KEYS.HOME) nextIndex = 0;
    else if (key === KEYS.END) nextIndex = lastIndex;
    else if (key === nextKey) {
      nextIndex = currentIndex >= lastIndex ? (loop ? 0 : lastIndex) : currentIndex + 1;
    } else {
      nextIndex = currentIndex <= 0 ? (loop ? lastIndex : 0) : currentIndex - 1;
    }

    const target = items[nextIndex];
    if (!target) return;
    event.preventDefault();
    target.focus();
    onNavigate?.(target);
  };
}
