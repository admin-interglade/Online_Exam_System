import { AlertCircle, Inbox, RotateCw } from 'lucide-react';

import { Button } from '@/components/buttons/Button';

import styles from './DataTable.module.css';

interface TableStatusProps {
  kind: 'empty' | 'error';
  message?: string;
  onRetry?: (() => void) | undefined;
}

const DEFAULT_MESSAGES = {
  empty: 'No records to display.',
  error: 'We couldn’t load this data. Please try again.',
} as const;

/** Built-in empty/error content for a table; callers can replace it via props. */
export function TableStatus({ kind, message, onRetry }: TableStatusProps) {
  const Icon = kind === 'error' ? AlertCircle : Inbox;
  return (
    <div className={styles.status} role={kind === 'error' ? 'alert' : undefined}>
      <Icon className={styles.statusIcon} aria-hidden="true" />
      <p>{message ?? DEFAULT_MESSAGES[kind]}</p>
      {kind === 'error' && onRetry && (
        <Button
          variant="secondary"
          size="sm"
          leadingIcon={<RotateCw aria-hidden="true" />}
          onClick={onRetry}
        >
          Retry
        </Button>
      )}
    </div>
  );
}
