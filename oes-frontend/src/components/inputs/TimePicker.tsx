import { type ComponentPropsWithRef, type ReactNode } from 'react';

import { FormField } from '@/components/forms/FormField';
import { cn } from '@/utils/class-names';

import styles from './Input.module.css';

export interface TimePickerProps extends Omit<
  ComponentPropsWithRef<'input'>,
  'type' | 'size' | 'value' | 'onChange'
> {
  label: ReactNode;
  /** 24-hour "HH:mm" or null. The browser renders it in the user's locale format. */
  value: string | null;
  onChange: (value: string | null) => void;
  /** Inclusive "HH:mm" bounds. */
  min?: string;
  max?: string;
  /** Step in seconds; 60 = minute precision (default), 900 = quarter hours. */
  step?: number;
  helperText?: ReactNode;
  error?: string | undefined;
  hideLabel?: boolean;
  className?: string;
}

const MINUTE_STEP_SECONDS = 60;

/**
 * Time input built on native <input type="time">, which gives locale formatting,
 * keyboard editing and screen-reader support without custom widgets.
 */
export function TimePicker({
  label,
  value,
  onChange,
  min,
  max,
  step = MINUTE_STEP_SECONDS,
  helperText,
  error,
  hideLabel,
  required,
  disabled,
  id,
  className,
  ...rest
}: TimePickerProps) {
  // "HH:mm" strings compare correctly lexicographically.
  const outOfRange = value !== null && ((min && value < min) || (max && value > max));
  const shownError =
    error ??
    (outOfRange ? `Enter a time between ${min ?? '00:00'} and ${max ?? '23:59'}` : undefined);

  return (
    <FormField
      label={label}
      id={id}
      helperText={helperText}
      error={shownError}
      required={required}
      hideLabel={hideLabel}
      className={className}
    >
      {(control) => (
        <div
          className={cn(styles.control, shownError && styles.invalid, disabled && styles.disabled)}
        >
          <input
            {...rest}
            {...control}
            type="time"
            value={value ?? ''}
            min={min}
            max={max}
            step={step}
            required={required}
            disabled={disabled}
            className={styles.input}
            onChange={(event) => {
              onChange(event.target.value === '' ? null : event.target.value);
            }}
          />
        </div>
      )}
    </FormField>
  );
}
