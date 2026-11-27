import { type ComponentPropsWithRef, type ReactNode, useId } from 'react';

import { cn } from '@/utils/class-names';

import styles from './Choice.module.css';

export interface RadioProps extends Omit<ComponentPropsWithRef<'input'>, 'type' | 'size'> {
  label: ReactNode;
  description?: ReactNode;
  invalid?: boolean;
}

/** Single radio. Normally rendered by RadioGroup, which owns name, value and errors. */
export function Radio({
  label,
  description,
  invalid = false,
  disabled,
  id,
  className,
  ...rest
}: RadioProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptionId = `${inputId}-description`;

  return (
    <label htmlFor={inputId} className={cn(styles.choice, disabled && styles.disabled, className)}>
      <span className={styles.controlBox}>
        <input
          {...rest}
          id={inputId}
          type="radio"
          disabled={disabled}
          aria-describedby={description ? descriptionId : undefined}
          className={cn(styles.radio, invalid && styles.invalidControl)}
        />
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
  );
}
