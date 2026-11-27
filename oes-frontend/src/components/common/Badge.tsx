import { type ReactNode } from 'react';

import { type Tone } from '@/types/ui';
import { cn } from '@/utils/class-names';

import styles from './Badge.module.css';

export interface BadgeProps {
  /** Visible text is required so status is never conveyed by color alone. */
  children: ReactNode;
  tone?: Tone;
  size?: 'sm' | 'md';
  /** Shows a small leading dot. Ignored when `icon` is provided. */
  dot?: boolean;
  icon?: ReactNode;
  className?: string;
}

/** Compact status label using semantic subtle tones. */
export function Badge({
  children,
  tone = 'neutral',
  size = 'md',
  dot = false,
  icon,
  className,
}: BadgeProps) {
  return (
    <span className={cn(styles.badge, styles[tone], styles[size], className)}>
      {icon ? (
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
      ) : (
        dot && <span className={styles.dot} aria-hidden="true" />
      )}
      {children}
    </span>
  );
}
