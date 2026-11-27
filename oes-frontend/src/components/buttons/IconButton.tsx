import { type ComponentPropsWithRef, type ReactNode } from 'react';

import { Spinner } from '@/components/loaders/Spinner';
import { type Size } from '@/types/ui';
import { cn } from '@/utils/class-names';

import styles from './IconButton.module.css';

export interface IconButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'children'> {
  /** Required: icon-only controls have no visible text. */
  'aria-label': string;
  icon: ReactNode;
  variant?: 'secondary' | 'tertiary' | 'danger';
  size?: Size;
  loading?: boolean;
}

/** Icon-only button. Meets a 44px touch target on coarse pointers. */
export function IconButton({
  icon,
  variant = 'tertiary',
  size = 'md',
  loading = false,
  disabled = false,
  type = 'button',
  className,
  onClick,
  ...rest
}: IconButtonProps) {
  const isInert = disabled || loading;
  return (
    <button
      {...rest}
      type={type}
      className={cn(styles.iconButton, styles[variant], styles[size], className)}
      disabled={disabled}
      aria-disabled={isInert || undefined}
      aria-busy={loading || undefined}
      onClick={isInert ? undefined : onClick}
    >
      {loading ? <Spinner size="sm" label={null} /> : icon}
    </button>
  );
}
