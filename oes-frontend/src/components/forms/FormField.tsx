import { type ReactNode, useId } from 'react';

import { cn } from '@/utils/class-names';

import styles from './FormField.module.css';

/** Ids and ARIA props a control must spread to be linked to its label and messages. */
export interface FieldControlProps {
  id: string;
  'aria-invalid': boolean | undefined;
  'aria-describedby': string | undefined;
  'aria-required': boolean | undefined;
}

export interface FormFieldProps {
  label: ReactNode;
  /** Explicit id for the control; generated when omitted. */
  id?: string;
  helperText?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  /** Visually hides the label while keeping it for assistive tech. Use sparingly. */
  hideLabel?: boolean;
  /** Extra content aligned right of the label, e.g. a character counter. */
  labelAddon?: ReactNode;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
}

/**
 * Label + control + helper/error layout shared by every input. The render prop hands the
 * control the ids it needs so error text is always linked through aria-describedby.
 */
export function FormField({
  label,
  id,
  helperText,
  error,
  required = false,
  hideLabel = false,
  labelAddon,
  className,
  children,
}: FormFieldProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const helperId = `${controlId}-helper`;
  const errorId = `${controlId}-error`;
  const describedBy =
    [error ? errorId : null, helperText ? helperId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cn(styles.field, className)}>
      <div className={cn(styles.labelRow, hideLabel && 'srOnly')}>
        <label htmlFor={controlId} className={styles.label}>
          {label}
          {required && (
            <span className={styles.required} aria-hidden="true">
              *
            </span>
          )}
        </label>
        {labelAddon}
      </div>
      {children({
        id: controlId,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy,
        'aria-required': required || undefined,
      })}
      {error && (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      )}
      {helperText && (
        <p id={helperId} className={styles.helper}>
          {helperText}
        </p>
      )}
    </div>
  );
}
