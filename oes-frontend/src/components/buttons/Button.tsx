import { type ComponentPropsWithRef, type ReactNode } from 'react';

import { Spinner } from '@/components/loaders/Spinner';
import { type Size } from '@/types/ui';
import { cn } from '@/utils/class-names';

import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'danger' | 'link';

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: ButtonVariant;
  size?: Size;
  /** Shows a spinner, sets aria-busy and blocks clicks. */
  loading?: boolean;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
  fullWidth?: boolean;
}

/** Standard action button. Defaults to type="button" so it never submits a form by accident. */
export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  leadingIcon,
  trailingIcon,
  fullWidth = false,
  type = 'button',
  className,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  const isInert = disabled || loading;
  return (
    <button
      {...rest}
      type={type}
      className={cn(
        styles.button,
        styles[variant],
        styles[size],
        fullWidth && styles.fullWidth,
        loading && styles.loading,
        className,
      )}
      // Loading keeps the button focusable (aria-disabled) so focus is not lost mid-action.
      disabled={disabled}
      aria-disabled={isInert || undefined}
      aria-busy={loading || undefined}
      onClick={isInert ? undefined : onClick}
    >
      {loading ? <Spinner size="sm" label={null} /> : leadingIcon}
      {children !== undefined && <span className={styles.label}>{children}</span>}
      {!loading && trailingIcon}
    </button>
  );
}
