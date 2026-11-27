import { type ReactNode } from 'react';
import { CircleAlert, RefreshCw } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { cn } from '@/utils/class-names';

import styles from './FeedbackState.module.css';

export interface ErrorStateProps {
  /** User-friendly title. Never pass raw backend messages or stack traces. */
  title?: ReactNode;
  message?: ReactNode;
  /** Renders a retry button when provided. */
  onRetry?: () => void;
  retrying?: boolean;
  retryLabel?: string;
  className?: string;
}

/** Friendly failure message with a retry action, for content that failed to load. */
export function ErrorState({
  title = 'Something went wrong',
  message = 'Please try again.',
  onRetry,
  retrying = false,
  retryLabel = 'Try again',
  className,
}: ErrorStateProps) {
  return (
    <div role="alert" className={cn(styles.state, className)}>
      <span className={cn(styles.iconWrap, styles.iconWrapError)}>
        <CircleAlert className={styles.icon} aria-hidden="true" />
      </span>
      <h3 className={styles.title}>{title}</h3>
      {message && <p className={styles.description}>{message}</p>}
      {onRetry && (
        <div className={styles.action}>
          <Button
            variant="secondary"
            leadingIcon={<RefreshCw aria-hidden="true" />}
            onClick={onRetry}
            loading={retrying}
          >
            {retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
