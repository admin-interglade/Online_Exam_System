import { type ComponentPropsWithRef, type ReactNode, type Ref, useId } from 'react';
import { Check, Minus } from 'lucide-react';

import { cn } from '@/utils/class-names';

import styles from './Choice.module.css';

export interface CheckboxProps extends Omit<ComponentPropsWithRef<'input'>, 'type' | 'size'> {
  label: ReactNode;
  description?: ReactNode;
  error?: string | undefined;
  /** Mixed state, e.g. "select all" when only some rows are selected. */
  indeterminate?: boolean;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

/** Checkbox with a 44px hit area that includes its label. Supports indeterminate. */
export function Checkbox({
  label,
  description,
  error,
  indeterminate = false,
  disabled,
  id,
  ref,
  className,
  'aria-describedby': ariaDescribedBy,
  ...rest
}: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptionId = `${inputId}-description`;
  const errorId = `${inputId}-error`;
  const describedBy =
    [ariaDescribedBy, error ? errorId : null, description ? descriptionId : null]
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <div className={cn(styles.wrapper, className)}>
      <label htmlFor={inputId} className={cn(styles.choice, disabled && styles.disabled)}>
        <span className={styles.controlBox}>
          <input
            {...rest}
            // indeterminate is a DOM property only, so it is applied through the ref.
            ref={(node) => {
              if (node) node.indeterminate = indeterminate;
              assignRef(ref, node);
            }}
            id={inputId}
            type="checkbox"
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={cn(styles.checkbox, error && styles.invalidControl)}
          />
          <Check className={styles.checkIcon} aria-hidden="true" />
          <Minus className={styles.minusIcon} aria-hidden="true" />
        </span>
        <span className={styles.text}>
          <span className={styles.label}>{label}</span>
          {description && (
            <span id={descriptionId} className={styles.description}>
              {description}
            </span>
          )}
        </span>
      </label>
      {error && (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
