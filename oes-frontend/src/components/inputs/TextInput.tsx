import { type ComponentPropsWithRef, type ReactNode, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

import { FormField } from '@/components/forms/FormField';
import { cn } from '@/utils/class-names';

import styles from './Input.module.css';

export interface TextInputProps extends Omit<ComponentPropsWithRef<'input'>, 'size' | 'prefix'> {
  label: ReactNode;
  helperText?: ReactNode;
  error?: string | undefined;
  hideLabel?: boolean;
  /** Icon or short text rendered inside the field before the value. */
  prefix?: ReactNode;
  /** Icon or short text rendered inside the field after the value. */
  suffix?: ReactNode;
  /** Wrapper class; use `inputClassName` to target the <input>. */
  className?: string;
  inputClassName?: string;
}

/**
 * Labelled text input. `type="password"` adds an accessible show/hide toggle.
 * Placeholder is a hint only; the visible label is always rendered.
 */
export function TextInput({
  label,
  helperText,
  error,
  hideLabel,
  prefix,
  suffix,
  required,
  disabled,
  type = 'text',
  id,
  className,
  inputClassName,
  ...rest
}: TextInputProps) {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const isPassword = type === 'password';
  const resolvedType = isPassword && passwordVisible ? 'text' : type;

  return (
    <FormField
      label={label}
      id={id}
      helperText={helperText}
      error={error}
      required={required}
      hideLabel={hideLabel}
      className={className}
    >
      {(control) => (
        <div className={cn(styles.control, error && styles.invalid, disabled && styles.disabled)}>
          {prefix && <span className={styles.affix}>{prefix}</span>}
          <input
            {...rest}
            {...control}
            type={resolvedType}
            required={required}
            disabled={disabled}
            className={cn(styles.input, inputClassName)}
          />
          {suffix && <span className={styles.affix}>{suffix}</span>}
          {isPassword && (
            <button
              type="button"
              className={styles.affixButton}
              onClick={() => {
                setPasswordVisible((visible) => !visible);
              }}
              aria-label={passwordVisible ? 'Hide password' : 'Show password'}
              aria-pressed={passwordVisible}
              aria-controls={control.id}
              disabled={disabled}
            >
              {passwordVisible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </button>
          )}
        </div>
      )}
    </FormField>
  );
}
