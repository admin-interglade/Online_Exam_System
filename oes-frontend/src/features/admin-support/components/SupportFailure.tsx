import { Link } from 'react-router';
import { ShieldAlert } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { ErrorState } from '@/components/feedback/ErrorState';

import { type SupportFailure } from '../support-model';
import { CopyButton } from './CopyButton';

import styles from '../AdminSupport.module.css';

/** The backend references a support user can share with Engineering. */
function References({ failure }: { failure: SupportFailure }) {
  if (!failure.correlationId && !failure.requestId) return null;
  return (
    <p className={styles.muted}>
      {failure.correlationId && (
        <span className={styles.idRow}>
          Reference: <span className={styles.mono}>{failure.correlationId}</span>
          <CopyButton value={failure.correlationId} label="reference" />
        </span>
      )}{' '}
      {failure.requestId && (
        <span className={styles.idRow}>
          Request: <span className={styles.mono}>{failure.requestId}</span>
          <CopyButton value={failure.requestId} label="request ID" />
        </span>
      )}
    </p>
  );
}

/**
 * One failed lookup: access denied, not found, a bad search, an unavailable service or anything
 * else. The service-unavailable and generic errors offer a retry.
 */
export function SupportFailureView({
  failure,
  onRetry,
  retrying = false,
}: {
  failure: SupportFailure;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  if (failure.kind === 'forbidden') {
    return (
      <div role="alert" className={styles.panel}>
        <h2>
          <ShieldAlert aria-hidden="true" size={20} /> {failure.title}
        </h2>
        <p>{failure.message}</p>
        <References failure={failure} />
      </div>
    );
  }
  if (failure.kind === 'notFound' || failure.kind === 'validation') {
    return (
      <Alert status={failure.kind === 'notFound' ? 'warning' : 'error'} title={failure.title}>
        {failure.message}
        <References failure={failure} />
      </Alert>
    );
  }
  if (failure.kind === 'unauthorized') {
    return (
      <Alert status="warning" title={failure.title}>
        {failure.message} <Link to="/login">Sign in</Link>
      </Alert>
    );
  }
  return (
    <>
      <ErrorState
        title={failure.title}
        message={failure.message}
        {...(onRetry ? { onRetry, retrying } : {})}
      />
      <References failure={failure} />
    </>
  );
}
