import { type FocusEventHandler, type KeyboardEvent, type ReactNode, useCallback } from 'react';
import { ChevronDown, X } from 'lucide-react';

import { FormField } from '@/components/forms/FormField';
import { KEYS } from '@/constants/keyboard';
import { type Option } from '@/types/ui';
import { cn } from '@/utils/class-names';

import { Listbox } from './Listbox';
import { SelectionChip } from './SelectionChip';
import { useListbox } from './use-listbox';

import inputStyles from './Input.module.css';
import styles from './Listbox.module.css';

export interface MultiSelectProps {
  label: ReactNode;
  options: readonly Option[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  onBlur?: FocusEventHandler<HTMLInputElement>;
  placeholder?: string;
  helperText?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  disabled?: boolean;
  hideLabel?: boolean;
  /** Shows a "clear all" button when anything is selected. */
  clearable?: boolean;
  searchable?: boolean;
  emptyText?: string;
  id?: string;
  className?: string;
}

/** Multi-value select. Selected values render as removable chips; the list stays open. */
export function MultiSelect({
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
  className,
}: MultiSelectProps) {
  const isSelected = useCallback((optionValue: string) => value.includes(optionValue), [value]);
  const onSelect = useCallback(
    (option: Option) => {
      onChange(
        value.includes(option.value)
          ? value.filter((item) => item !== option.value)
          : [...value, option.value],
      );
    },
    [onChange, value],
  );
  const listbox = useListbox({
    options,
    isSelected,
    onSelect,
    searchable,
    closeOnSelect: false,
    disabled,
  });
  const selectedOptions = value
    .map((item) => options.find((option) => option.value === item))
    .filter((option): option is Option => option !== undefined);

  const remove = (optionValue: string) => {
    onChange(value.filter((item) => item !== optionValue));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const last = value[value.length - 1];
    if (event.key === KEYS.BACKSPACE && listbox.query === '' && last !== undefined) {
      remove(last);
      return;
    }
    listbox.handleKeyDown(event);
  };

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
              styles.multiControl,
              error && inputStyles.invalid,
              disabled && inputStyles.disabled,
            )}
          >
            {selectedOptions.map((option) => (
              <SelectionChip
                key={option.value}
                label={option.label}
                disabled={disabled}
                onRemove={() => {
                  remove(option.value);
                }}
              />
            ))}
            <input
              {...control}
              role="combobox"
              aria-expanded={listbox.isOpen}
              aria-controls={listbox.listboxId}
              aria-haspopup="listbox"
              aria-autocomplete={listbox.isSearchable ? 'list' : 'none'}
              aria-activedescendant={listbox.activeDescendant}
              autoComplete="off"
              readOnly={!listbox.isSearchable}
              disabled={disabled}
              placeholder={selectedOptions.length === 0 ? placeholder : undefined}
              value={listbox.query}
              className={cn(inputStyles.input, styles.combobox, styles.comboboxInput)}
              onChange={(event) => {
                listbox.setQuery(event.target.value);
              }}
              onClick={() => {
                if (listbox.isOpen) listbox.close();
                else listbox.open();
              }}
              onKeyDown={handleKeyDown}
              onBlur={onBlur}
            />
            {clearable && value.length > 0 && !disabled && (
              <button
                type="button"
                className={inputStyles.affixButton}
                aria-label="Clear all selections"
                onClick={() => {
                  onChange([]);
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
            multiple
            emptyText={emptyText}
            aria-label={typeof label === 'string' ? label : undefined}
          />
        </div>
      )}
    </FormField>
  );
}
