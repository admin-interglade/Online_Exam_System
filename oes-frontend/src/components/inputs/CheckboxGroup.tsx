import { type ReactNode } from 'react';

import { Fieldset } from '@/components/forms/Fieldset';
import { type Option } from '@/types/ui';
import { cn } from '@/utils/class-names';

import { Checkbox } from './Checkbox';

import styles from './Choice.module.css';

export interface CheckboxGroupProps {
  legend: ReactNode;
  options: readonly Option[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  name?: string;
  helperText?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  disabled?: boolean;
  orientation?: 'vertical' | 'horizontal';
  className?: string;
}

/** Set of related checkboxes grouped with fieldset/legend. */
export function CheckboxGroup({
  legend,
  options,
  value,
  onChange,
  name,
  helperText,
  error,
  required,
  disabled = false,
  orientation = 'vertical',
  className,
}: CheckboxGroupProps) {
  const toggle = (optionValue: string, checked: boolean) => {
    onChange(checked ? [...value, optionValue] : value.filter((item) => item !== optionValue));
  };

  return (
    <Fieldset
      legend={legend}
      variant="group"
      helperText={helperText}
      error={error}
      required={required}
      disabled={disabled}
      className={className}
    >
      <div className={cn(styles.options, orientation === 'horizontal' && styles.horizontal)}>
        {options.map((option) => (
          <Checkbox
            key={option.value}
            name={name}
            value={option.value}
            label={option.label}
            checked={value.includes(option.value)}
            disabled={disabled || option.disabled}
            aria-invalid={error ? true : undefined}
            onChange={(event) => {
              toggle(option.value, event.target.checked);
            }}
          />
        ))}
      </div>
    </Fieldset>
  );
}
