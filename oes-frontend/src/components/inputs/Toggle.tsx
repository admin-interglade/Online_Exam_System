import { type ComponentPropsWithRef, type ReactNode, useId } from 'react';

import { cn } from '@/utils/class-names';

import styles from './Choice.module.css';

export interface ToggleProps extends Omit<
  ComponentPropsWithRef<'input'>,
  'type' | 'size' | 'role'
> {
  label: ReactNode;
  description?: ReactNode;
}

/** On/off switch (input[type=checkbox][role=switch]) for settings that apply immediately. */
export function Toggle({ label, description, disabled, id, className, ...rest }: ToggleProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptionId = `${inputId}-description`;

  return (
    <label htmlFor={inputId} className={cn(styles.choice, disabled && styles.disabled, className)}>
      <span className={styles.controlBox}>
        <input
          {...rest}
          id={inputId}
          type="checkbox"
          role="switch"
          disabled={disabled}
          aria-describedby={description ? descriptionId : undefined}
          className={styles.switch}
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
