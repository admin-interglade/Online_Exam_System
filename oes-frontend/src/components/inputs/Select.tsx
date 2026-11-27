import { type FocusEventHandler, type ReactNode, useCallback } from 'react';
import { ChevronDown, X } from 'lucide-react';

import { FormField } from '@/components/forms/FormField';
import { type Option } from '@/types/ui';
import { cn } from '@/utils/class-names';

import { Listbox } from './Listbox';
import { useListbox } from './use-listbox';

import inputStyles from './Input.module.css';
import styles from './Listbox.module.css';

export interface SelectProps {
  label: ReactNode;
  options: readonly Option[];
  value: string | null;
  onChange: (value: string | null) => void;
  onBlur?: FocusEventHandler<HTMLInputElement>;
  placeholder?: string;
  helperText?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  disabled?: boolean;
  hideLabel?: boolean;
  /** Shows a clear button when a value is selected. */
  clearable?: boolean;
  /** Overrides the automatic "searchable above threshold" behaviour. */
  searchable?: boolean;
  emptyText?: string;
  id?: string;
  name?: string;
  className?: string;
}

/** Single-value select built on the ARIA 1.2 combobox pattern. */
export function Select({
  label,
  options,
  value,
  onChange,
  onBlur,
  placeholder = 'Select…',
  helperText,
  error,
  required,
  disabled = false,
  hideLabel,
  clearable = false,
  searchable,
  emptyText,
  id,
  name,
  className,
}: SelectProps) {
  const isSelected = useCallback((optionValue: string) => optionValue === value, [value]);
  const onSelect = useCallback((option: Option) => onChange(option.value), [onChange]);
  const listbox = useListbox({
    options,
    isSelected,
    onSelect,
    searchable,
    closeOnSelect: true,
    disabled,
  });
  const selectedLabel = options.find((option) => option.value === value)?.label ?? '';
  const inputValue = listbox.isSearchable && listbox.isOpen ? listbox.query : selectedLabel;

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
        <div ref={listbox.containerRef} className={styles.root}>
          <div
            className={cn(
              inputStyles.control,
              error && inputStyles.invalid,
              disabled && inputStyles.disabled,
            )}
          >
            <input
              {...control}
              name={name}
              role="combobox"
              aria-expanded={listbox.isOpen}
              aria-controls={listbox.listboxId}
              aria-haspopup="listbox"
              aria-autocomplete={listbox.isSearchable ? 'list' : 'none'}
              aria-activedescendant={listbox.activeDescendant}
              autoComplete="off"
              readOnly={!listbox.isSearchable}
              disabled={disabled}
              required={required}
              placeholder={selectedLabel || placeholder}
              value={inputValue}
              className={cn(inputStyles.input, styles.combobox)}
              onChange={(event) => {
                listbox.setQuery(event.target.value);
              }}
              onClick={() => {
                if (listbox.isOpen) listbox.close();
                else listbox.open();
              }}
              onKeyDown={listbox.handleKeyDown}
              onBlur={onBlur}
            />
            {clearable && value !== null && !disabled && (
              <button
                type="button"
                className={inputStyles.affixButton}
                aria-label="Clear selection"
                onClick={() => {
                  onChange(null);
                }}
              >
                <X aria-hidden="true" />
              </button>
            )}
            <ChevronDown
              className={cn(styles.chevron, listbox.isOpen && styles.chevronOpen)}
              aria-hidden="true"
            />
          </div>
          <Listbox
            state={listbox}
            isSelected={isSelected}
            emptyText={emptyText}
            aria-label={typeof label === 'string' ? label : undefined}
          />
        </div>
      )}
    </FormField>
  );
}
