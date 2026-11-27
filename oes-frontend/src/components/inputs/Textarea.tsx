import { type ChangeEvent, type ComponentPropsWithRef, type ReactNode, useState } from 'react';

import { FormField } from '@/components/forms/FormField';
import { cn } from '@/utils/class-names';

import styles from './Input.module.css';

export interface TextareaProps extends ComponentPropsWithRef<'textarea'> {
  label: ReactNode;
  helperText?: ReactNode;
  error?: string | undefined;
  hideLabel?: boolean;
  /** Shows "used / max" next to the label. Requires `maxLength`. Defaults to true when set. */
  showCounter?: boolean;
  className?: string;
  textareaClassName?: string;
}

/** Labelled multi-line input with optional character counter. */
export function Textarea({
  label,
  helperText,
  error,
  hideLabel,
  showCounter,
  required,
  disabled,
  maxLength,
  id,
  value,
  defaultValue,
  onChange,
  className,
  textareaClassName,
  rows = 4,
  ...rest
}: TextareaProps) {
  // Track length for uncontrolled usage; controlled value wins when provided.
  const [uncontrolledLength, setUncontrolledLength] = useState(
    typeof defaultValue === 'string' ? defaultValue.length : 0,
  );
  const length = typeof value === 'string' ? value.length : uncontrolledLength;
  const counterVisible = (showCounter ?? maxLength !== undefined) && maxLength !== undefined;

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setUncontrolledLength(event.target.value.length);
    onChange?.(event);
  };

  const counter = counterVisible ? (
    <span
      className={cn(styles.counter, length >= maxLength && styles.counterOver)}
      aria-live="polite"
    >
      {length} / {maxLength}
    </span>
  ) : undefined;

  return (
    <FormField
      label={label}
      id={id}
      helperText={helperText}
      error={error}
      required={required}
      hideLabel={hideLabel}
      labelAddon={counter}
      className={className}
    >
      {(control) => (
        <div
          className={cn(
            styles.control,
            styles.textareaControl,
            error && styles.invalid,
            disabled && styles.disabled,
          )}
        >
          <textarea
            {...rest}
            {...control}
            rows={rows}
            value={value}
            defaultValue={defaultValue}
            onChange={handleChange}
            maxLength={maxLength}
            required={required}
            disabled={disabled}
            className={cn(styles.input, styles.textarea, textareaClassName)}
          />
        </div>
      )}
    </FormField>
  );
}
