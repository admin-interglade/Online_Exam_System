import { type ReactNode } from 'react';
import { X } from 'lucide-react';

import { IconButton } from '@/components/buttons/IconButton';
import { type Status } from '@/types/ui';
import { cn } from '@/utils/class-names';

import { STATUS_META } from './status-meta';

import styles from './Alert.module.css';

export interface AlertProps {
  status?: Status;
  title?: ReactNode;
  children?: ReactNode;
  /** Renders a dismiss button when provided. */
  onDismiss?: () => void;
  /** Optional action, e.g. a link-variant Button. */
  action?: ReactNode;
  className?: string;
}

/**
 * Inline, persistent message. Errors and warnings use role="alert" (assertive); success and
 * info use role="status" (polite).
 */
export function Alert({
  status = 'info',
  title,
  children,
  onDismiss,
  action,
  className,
}: AlertProps) {
  const { icon: Icon, label } = STATUS_META[status];
  const isUrgent = status === 'error' || status === 'warning';

  return (
    <div
      role={isUrgent ? 'alert' : 'status'}
      className={cn(styles.alert, styles[status], className)}
    >
      <Icon className={styles.icon} aria-hidden="true" />
      <div className={styles.content}>
        {title && (
          <p className={styles.title}>
            <span className="srOnly">{label} </span>
            {title}
          </p>
        )}
        {children && (
          <div className={styles.message}>
            {!title && <span className="srOnly">{label} </span>}
            {children}
          </div>
        )}
        {action && <div className={styles.action}>{action}</div>}
      </div>
      {onDismiss && (
        <IconButton
          aria-label="Dismiss"
          icon={<X aria-hidden="true" />}
          size="sm"
          onClick={onDismiss}
          className={styles.dismiss}
        />
      )}
    </div>
  );
}
