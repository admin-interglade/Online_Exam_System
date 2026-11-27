import { useEffect } from 'react';
import { type Blocker, useBlocker } from 'react-router';

/**
 * Warns before leaving a page with unsaved changes: the browser's native prompt on
 * reload/close, and a blocker for in-app navigation. Render <UnsavedChangesDialog
 * blocker={blocker} /> to let the user confirm or stay.
 *
 * @param when typically `form.isDirty && !form.isSubmitting`
 */
export function useUnsavedChangesWarning(when: boolean): Blocker {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      when && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (!when) return undefined;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [when]);

  return blocker;
}
