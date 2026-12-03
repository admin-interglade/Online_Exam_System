import { type ReactNode } from 'react';
import { CircleSlash, type LucideIcon } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ApiError } from '@/services/api/api-error';
import { cn } from '@/utils/class-names';

import styles from './dashboard.module.css';

/** The slice of a React Query result a widget needs. */
export interface WidgetQueryState {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  isPlaceholderData?: boolean;
  refetch: () => unknown;
}

export interface DashboardWidgetProps {
  title: string;
  description?: ReactNode;
  icon: LucideIcon;
  /** Reporting period label, shown in the header. */
  period?: ReactNode;
  /** `false` when the backend says the capability does not exist yet. */
  available?: boolean;
  query?: WidgetQueryState;
  /** Shown instead of `children` when the loaded data is empty. */
  empty?: { title: string; description?: string } | null;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.kind === 'forbidden') return 'You do not have access to these figures.';
    if (error.kind === 'unauthorized')
      return 'Your session has ended. Sign in again to see these figures.';
    return error.userMessage;
  }
  return 'These figures could not be loaded.';
}

/**
 * One dashboard widget: header, then exactly one of unavailable / loading / error / empty /
 * content. A failed widget never shows numbers (no fake zeros) and offers its own retry.
 */
export function DashboardWidget({
  title,
  description,
  icon: Icon,
  period,
  available = true,
  query,
  empty,
  actions,
  className,
  children,
}: DashboardWidgetProps) {
  const updating = Boolean(query?.isPlaceholderData && query.isFetching);
  let body: ReactNode;
  if (!available) {
    body = (
      <EmptyState
        icon={CircleSlash}
        title="Not available yet"
        description="This capability has not been built in the portal yet. Nothing is counted here until it is."
      />
    );
  } else if (query?.isPending) {
    body = (
      <div className={styles.loading} role="status">
        <span className="srOnly">Loading {title.toLowerCase()}…</span>
        <Skeleton variant="block" height="var(--space-16)" />
        <Skeleton width="70%" />
        <Skeleton width="45%" />
      </div>
    );
  } else if (query?.isError) {
    body = (
      <ErrorState
        title={`${title} could not be loaded`}
        message={errorMessage(query.error)}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  } else if (empty) {
    body = <EmptyState title={empty.title} description={empty.description} />;
  } else {
    body = children;
  }

  return (
    <Card
      as="section"
      aria-busy={query?.isPending || updating ? true : undefined}
      className={cn(styles.widget, className)}
      title={
        <span className={styles.widgetTitle}>
          <Icon className={styles.widgetIcon} aria-hidden="true" />
          {title}
        </span>
      }
      description={
        description || period ? (
          <>
            {description}
            {period && <span className={styles.period}>{period}</span>}
          </>
        ) : undefined
      }
      actions={
        <>
          {updating && (
            <Badge size="sm" tone="info">
              Updating…
            </Badge>
          )}
          {actions}
        </>
      }
    >
      <div className={cn(styles.widgetBody, updating && styles.stale)}>{body}</div>
    </Card>
  );
}
