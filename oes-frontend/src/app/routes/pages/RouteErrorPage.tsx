import { useEffect } from 'react';
import { isRouteErrorResponse, useRouteError } from 'react-router';

import { ErrorState } from '@/components/feedback/ErrorState';
import { HTTP_STATUS } from '@/constants/http';
import { logger } from '@/utils/logger';

import { NotFoundPage } from './NotFoundPage';

import styles from './PlaceholderPage.module.css';

/**
 * Router error boundary. Shows a friendly message — never the raw error — and sends the
 * details to the development log only.
 */
export function RouteErrorPage() {
  const error = useRouteError();

  useEffect(() => {
    logger.error('Unhandled route error', error);
  }, [error]);

  if (isRouteErrorResponse(error) && error.status === HTTP_STATUS.NOT_FOUND) {
    return <NotFoundPage />;
  }

  return (
    <div className={styles.centered}>
      <ErrorState
        title="Something went wrong"
        message="This page could not be displayed. Reload to try again."
        retryLabel="Reload page"
        onRetry={() => {
          window.location.reload();
        }}
      />
    </div>
  );
}
