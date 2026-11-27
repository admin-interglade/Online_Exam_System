import { cn } from '@/utils/class-names';

import styles from './Spinner.module.css';

export interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  /** Accessible label. Pass `null` when a parent already announces the busy state. */
  label?: string | null;
  className?: string;
}

/** Indeterminate spinner for in-progress actions. Use Skeleton for loading content. */
export function Spinner({ size = 'md', label = 'Loading', className }: SpinnerProps) {
  return (
    <span
      className={cn(styles.spinner, styles[size], className)}
      role={label ? 'status' : undefined}
      aria-label={label ?? undefined}
      aria-hidden={label ? undefined : true}
    />
  );
}
