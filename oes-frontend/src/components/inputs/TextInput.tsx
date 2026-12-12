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
  /** `lg`: taller field with larger text, used on the sign-in and recovery pages. */
  fieldSize?: 'md' | 'lg';
  /** Content aligned right of the label, e.g. a "Forgot password?" link. */
  labelAddon?: ReactNode;
  /** Password fields only: show/hide toggle as an eye icon (default) or a SHOW/HIDE text button. */
  revealToggle?: 'icon' | 'text';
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
  labelAddon,
  revealToggle = 'icon',
  fieldSize = 'md',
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
      labelAddon={labelAddon}
      className={className}
    >
      {(control) => (
        <div
          className={cn(
            styles.control,
            fieldSize === 'lg' && styles.controlLg,
            error && styles.invalid,
            disabled && styles.disabled,
          )}
        >
          {prefix && <span className={styles.affix}>{prefix}</span>}
          <input
            {...rest}
            {...control}
            // Keep the caller's descriptions (e.g. the question an answer box belongs to) as well
            // as the field's own helper and error text.
            aria-describedby={
              [rest['aria-describedby'], control['aria-describedby']].filter(Boolean).join(' ') ||
              undefined
            }
            type={resolvedType}
            required={required}
            disabled={disabled}
            className={cn(styles.input, inputClassName)}
          />
          {suffix && <span className={styles.affix}>{suffix}</span>}
          {isPassword && (
            <button
              type="button"
              className={cn(styles.affixButton, revealToggle === 'text' && styles.revealText)}
              onClick={() => {
                setPasswordVisible((visible) => !visible);
              }}
              aria-label={passwordVisible ? 'Hide password' : 'Show password'}
              aria-pressed={passwordVisible}
              aria-controls={control.id}
              disabled={disabled}
            >
              {revealToggle === 'text' ? (
                <span aria-hidden="true">{passwordVisible ? 'Hide' : 'Show'}</span>
              ) : passwordVisible ? (
                <EyeOff aria-hidden="true" />
              ) : (
                <Eye aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      )}
    </FormField>
  );
}
