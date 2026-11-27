import { type RefObject, useEffect, useRef } from 'react';

/**
 * Calls `handler` when a pointer press lands outside every element in `refs`.
 * Used by dropdowns, comboboxes and popovers.
 */
export function useClickOutside(
  refs: ReadonlyArray<RefObject<HTMLElement | null>>,
  handler: () => void,
  enabled = true,
): void {
  // Keep the latest handler without re-binding the document listener each render.
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(() => {
    if (!enabled) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const inside = refs.some((ref) => ref.current?.contains(target));
      if (!inside) handlerRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [refs, enabled]);
}
