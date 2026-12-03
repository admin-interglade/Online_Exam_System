import { lazy, Suspense } from 'react';

import { HEADER_ACTIONS } from '@/app/routes/feature-registry';
import { useAccess } from '@/hooks/use-access';

/** Created once per action, so each feature control's code loads only when first shown. */
const LAZY_ACTIONS = HEADER_ACTIONS.map((action) => ({ ...action, Component: lazy(action.load) }));

/**
 * Header controls contributed by feature modules (e.g. the student notification bell), shown
 * only to users who satisfy each control's access requirement.
 */
export function HeaderActions() {
  const can = useAccess();
  return (
    <>
      {LAZY_ACTIONS.filter((action) => !action.access || can(action.access)).map(
        ({ id, Component }) => (
          <Suspense key={id} fallback={null}>
            <Component />
          </Suspense>
        ),
      )}
    </>
  );
}
