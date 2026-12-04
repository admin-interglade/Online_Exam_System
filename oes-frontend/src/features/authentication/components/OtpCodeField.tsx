import { type CSSProperties, useState } from 'react';

import { FormField } from '@/components/forms/FormField';
import { cn } from '@/utils/class-names';

import { sanitizeOtp } from '../password-recovery-model';

import styles from './OtpCodeField.module.css';

export interface OtpCodeFieldProps {
  label: string;
  length: number;
  value: string;
  onChange: (code: string) => void;
  error?: string | undefined;
  /** Focus the field when it appears (the code is the only task on its step). */
  focusOnMount?: boolean;
}

/**
 * A code drawn as one box per digit. Underneath is a single numeric input, so pasting
 * "123 456", SMS autofill (`one-time-code`) and screen readers all treat it as one value.
 */
export function OtpCodeField({
  label,
  length,
  value,
  onChange,
  error,
  focusOnMount = false,
}: OtpCodeFieldProps) {
  const [focused, setFocused] = useState(focusOnMount);
  const active = Math.min(value.length, length - 1);
  const style = { '--otp-length': length } as CSSProperties;

  return (
    <FormField label={label} error={error} required>
      {(control) => (
        <div className={styles.otp} style={style}>
          <input
            {...control}
            className={styles.input}
            name="otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the code is the only task on this step
            autoFocus={focusOnMount}
            required
            value={value}
            onChange={(event) => {
              onChange(sanitizeOtp(event.target.value, length));
            }}
            onFocus={() => {
              setFocused(true);
            }}
            onBlur={() => {
              setFocused(false);
            }}
          />
          <div className={styles.boxes} aria-hidden="true">
            {Array.from({ length }, (_, index) => (
              <span
                key={index}
                className={cn(
                  styles.box,
                  focused && index === active && styles.boxActive,
                  error && styles.boxInvalid,
                )}
              >
                {value[index] ?? <span className={styles.dot} />}
              </span>
            ))}
          </div>
        </div>
      )}
    </FormField>
  );
}
