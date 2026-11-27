import { type ReactNode } from 'react';
import { X } from 'lucide-react';

import { STATUS_META } from '@/components/alerts/status-meta';
import { IconButton } from '@/components/buttons/IconButton';
import { type Status } from '@/types/ui';
import { cn } from '@/utils/class-names';

import styles from './Toast.module.css';

export interface ToastProps {
  id: string;
  status: Status;
  title?: ReactNode;
  message: ReactNode;
  onDismiss: (id: string) => void;
  action?: ReactNode;
  className?: string;
}

/**
 * Presentational toast. Timing, stacking and the aria-live region belong to the toast
 * viewport, so this component sets no live role of its own (avoids double announcements).
 */
export function Toast({ id, status, title, message, onDismiss, action, className }: ToastProps) {
  const { icon: Icon, label } = STATUS_META[status];

  return (
    <div className={cn(styles.toast, styles[status], className)}>
      <Icon className={styles.icon} aria-hidden="true" />
      <div className={styles.content}>
        {title && <p className={styles.title}>{title}</p>}
        <div className={styles.message}>
          <span className="srOnly">{label} </span>
          {message}
        </div>
        {action && <div className={styles.action}>{action}</div>}
      </div>
      <IconButton
        aria-label="Dismiss notification"
        icon={<X aria-hidden="true" />}
        size="sm"
        onClick={() => {
          onDismiss(id);
        }}
        className={styles.dismiss}
      />
    </div>
  );
}
