import { LayoutDashboard } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Button } from '@/components/buttons/Button';
import { ErrorState } from '@/components/feedback/ErrorState';

import styles from './ErrorFallback.module.css';

export type BoundaryScope = 'root' | 'exam' | 'route';

export interface ErrorFallbackProps {
  scope: BoundaryScope;
  /** The OES-115 correlation id of the moment of the failure: what support asks for. */
  reference: string | null;
  onRetry: () => void;
}

const MESSAGES: Record<BoundaryScope, string> = {
  root: 'The application ran into a problem. Reload to try again.',
  route: 'This page could not be displayed. Try again, or go back to your dashboard.',
  exam: 'The exam screen ran into a problem. Reload to continue. Answers already sent to the server are kept.',
};

/**
 * What a student sees when a screen crashes: a friendly message, a way to recover and a
 * reference to quote to support. Never the error, its message or a stack.
 */
export function ErrorFallback({ scope, reference, onRetry }: ErrorFallbackProps) {
  return (
    <div className={styles.centered}>
      <ErrorState
        title="Something went wrong"
        message={MESSAGES[scope]}
        retryLabel="Try again"
        onRetry={onRetry}
      />
      <div className={styles.actions}>
        <Button
          variant="secondary"
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload page
        </Button>
        <Button
          variant="tertiary"
          leadingIcon={<LayoutDashboard aria-hidden="true" />}
          onClick={() => {
            window.location.assign(ROUTES.DASHBOARD);
          }}
        >
          Back to dashboard
        </Button>
      </div>
      {reference && <p className={styles.reference}>Reference: {reference}</p>}
    </div>
  );
}
