import { type ComponentPropsWithRef, type ReactNode, useId } from 'react';

import { cn } from '@/utils/class-names';

import styles from './Fieldset.module.css';

export interface FieldsetProps extends Omit<ComponentPropsWithRef<'fieldset'>, 'children'> {
  legend: ReactNode;
  /** "section" groups form sections; "group" labels a set of choices (radios, checkboxes). */
  variant?: 'section' | 'group';
  helperText?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  hideLegend?: boolean;
  children: ReactNode;
}

/** Semantic fieldset + legend with helper and error text linked through aria-describedby. */
export function Fieldset({
  legend,
  variant = 'section',
  helperText,
  error,
  required = false,
  hideLegend = false,
  className,
  children,
  ...rest
}: FieldsetProps) {
  const baseId = useId();
  const helperId = `${baseId}-helper`;
  const errorId = `${baseId}-error`;
  const describedBy =
    [error ? errorId : null, helperText ? helperId : null].filter(Boolean).join(' ') || undefined;

  return (
    <fieldset
      {...rest}
      className={cn(styles.fieldset, styles[variant], className)}
      aria-describedby={describedBy}
      aria-invalid={error ? true : undefined}
    >
      <legend className={cn(styles.legend, hideLegend && 'srOnly')}>
        {legend}
        {required && (
          <span className={styles.required} aria-hidden="true">
            *
          </span>
        )}
      </legend>
      {helperText && (
        <p id={helperId} className={styles.helper}>
          {helperText}
        </p>
      )}
      {children}
      {error && (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      )}
    </fieldset>
  );
}
