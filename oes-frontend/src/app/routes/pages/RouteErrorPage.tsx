import { useEffect, useMemo } from 'react';
import { isRouteErrorResponse, useNavigate, useRouteError } from 'react-router';
import { LayoutDashboard } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Button } from '@/components/buttons/Button';
import { ErrorState } from '@/components/feedback/ErrorState';
import { HTTP_STATUS } from '@/constants/http';
import { captureError } from '@/error-tracking/capture';
import { correlation, currentCorrelationId } from '@/services/logger/correlation-scope';
import { logger } from '@/utils/logger';

import { NotFoundPage } from './NotFoundPage';

import styles from './PlaceholderPage.module.css';

export interface RouteErrorPageProps {
  /**
   * `app`: rendered inside the signed-in shell (the sidebar and header stay usable), so it also
   * offers a way back to the dashboard. `page` (default): the last-resort, full-page boundary.
   */
  scope?: 'app' | 'page';
}

/**
 * Router error boundary. Shows a friendly message — never the raw error — and sends the
 * details to the development log only.
 *
 * Boundaries are nested (see router.tsx): each feature's routes and each layout's children have
 * their own, so a crash replaces only the broken page and the surrounding layout keeps working.
 * React Router clears the error on the next navigation, so the sidebar links recover the page.
 */
export function RouteErrorPage({ scope = 'page' }: RouteErrorPageProps) {
  const error = useRouteError();
  const navigate = useNavigate();

  const reference = useMemo(() => correlation.lastKnown() ?? currentCorrelationId(), []);

  useEffect(() => {
    // A missing page is not a failure; everything else is reported once with its reference.
    if (!(isRouteErrorResponse(error) && error.status === HTTP_STATUS.NOT_FOUND)) {
      captureError(error, { component: 'route', level: 'error', correlationId: reference });
    }
    logger.error('Unhandled route error', error);
  }, [error, reference]);

  if (isRouteErrorResponse(error) && error.status === HTTP_STATUS.NOT_FOUND) {
    return <NotFoundPage />;
  }

  return (
    <div className={styles.centered}>
      <ErrorState
        title="Something went wrong"
        message={
          scope === 'app'
            ? 'This page could not be displayed. Reload to try again, or go back to your dashboard.'
            : 'This page could not be displayed. Reload to try again.'
        }
        retryLabel="Reload page"
        onRetry={() => {
          window.location.reload();
        }}
      />
      <p className={styles.muted}>Reference: {reference}</p>
      {scope === 'app' && (
        <Button
          variant="tertiary"
          leadingIcon={<LayoutDashboard aria-hidden="true" />}
          onClick={() => void navigate(ROUTES.DASHBOARD)}
        >
          Back to dashboard
        </Button>
      )}
    </div>
  );
}
