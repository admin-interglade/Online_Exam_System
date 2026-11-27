import { type FocusEventHandler, type ReactNode, useId } from 'react';

import { Fieldset } from '@/components/forms/Fieldset';
import { type Option } from '@/types/ui';
import { cn } from '@/utils/class-names';

import { Radio } from './Radio';

import styles from './Choice.module.css';

export interface RadioGroupProps {
  legend: ReactNode;
  options: readonly Option[];
  value: string | null;
  onChange: (value: string) => void;
  onBlur?: FocusEventHandler<HTMLInputElement>;
  /** Shared input name; generated when omitted. */
  name?: string;
  helperText?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  disabled?: boolean;
  orientation?: 'vertical' | 'horizontal';
  className?: string;
}

/** Mutually exclusive choices. Native radios give arrow-key navigation for free. */
export function RadioGroup({
  legend,
  options,
  value,
  onChange,
  onBlur,
  name,
  helperText,
  error,
  required,
  disabled = false,
  orientation = 'vertical',
  className,
}: RadioGroupProps) {
  const generatedName = useId();
  const groupName = name ?? generatedName;

  return (
    <Fieldset
      legend={legend}
      variant="group"
      helperText={helperText}
      error={error}
      required={required}
      disabled={disabled}
      role="radiogroup"
      className={className}
    >
      <div className={cn(styles.options, orientation === 'horizontal' && styles.horizontal)}>
        {options.map((option) => (
          <Radio
            key={option.value}
            name={groupName}
            value={option.value}
            label={option.label}
            checked={value === option.value}
            required={required}
            disabled={disabled || option.disabled}
            invalid={Boolean(error)}
            onBlur={onBlur}
            onChange={() => {
              onChange(option.value);
            }}
          />
        ))}
      </div>
    </Fieldset>
  );
}
