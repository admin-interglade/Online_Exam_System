import { type ReactNode } from 'react';
import { Inbox, type LucideIcon } from 'lucide-react';

import { cn } from '@/utils/class-names';

import styles from './FeedbackState.module.css';

export interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  /** Primary next step, e.g. <Button>Create exam</Button>. */
  action?: ReactNode;
  className?: string;
}

/** Shown when a list, table or page has no content yet. */
export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div className={cn(styles.state, className)}>
      <span className={styles.iconWrap}>
        <Icon className={styles.icon} aria-hidden="true" />
      </span>
      <h3 className={styles.title}>{title}</h3>
      {description && <p className={styles.description}>{description}</p>}
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
