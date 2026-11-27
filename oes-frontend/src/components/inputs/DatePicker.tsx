import { type FocusEvent, type ReactNode, useMemo, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';

import { FormField } from '@/components/forms/FormField';
import { KEYS } from '@/constants/keyboard';
import { useClickOutside } from '@/hooks/use-click-outside';
import { cn } from '@/utils/class-names';
import {
  formatDisplayDate,
  getDateFormatPattern,
  isDateInRange,
  parseDisplayDate,
  type WeekStart,
} from '@/utils/date';

import { Calendar } from './Calendar';

import styles from './DatePicker.module.css';
import inputStyles from './Input.module.css';

export interface DatePickerProps {
  label: ReactNode;
  /** ISO "YYYY-MM-DD" or null. */
  value: string | null;
  onChange: (value: string | null) => void;
  onBlur?: (event: FocusEvent<HTMLInputElement>) => void;
  /** Inclusive ISO bounds; dates outside are blocked in the calendar and when typed. */
  min?: string;
  max?: string;
  /** Defaults to the browser locale. */
  locale?: string;
  weekStartsOn?: WeekStart;
  helperText?: ReactNode;
  /** External (form) error. Takes precedence over the built-in parse/range error. */
  error?: string | undefined;
  /** Notified when typed text is rejected, so forms can track validity. */
  onInvalidInput?: (reason: 'format' | 'range') => void;
  required?: boolean;
  disabled?: boolean;
  hideLabel?: boolean;
  id?: string;
  name?: string;
  className?: string;
}

/** Date input accepting typed locale-format text or a pick from the calendar popover. */
export function DatePicker({
  label,
  value,
  onChange,
  onBlur,
  min,
  max,
  locale,
  weekStartsOn,
  helperText,
  error,
  onInvalidInput,
  required,
  disabled = false,
  hideLabel,
  id,
  name,
  className,
}: DatePickerProps) {
  const pattern = useMemo(() => getDateFormatPattern(locale), [locale]);
  const [text, setText] = useState(() => formatDisplayDate(value, locale));
  const [syncedValue, setSyncedValue] = useState(value);
  const [inputError, setInputError] = useState<string | undefined>();
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  // Re-sync the visible text when the value changes from outside (derived-state pattern).
  if (value !== syncedValue) {
    setSyncedValue(value);
    setText(formatDisplayDate(value, locale));
    setInputError(undefined);
  }

  const outsideRefs = useMemo(() => [rootRef], []);
  useClickOutside(
    outsideRefs,
    () => {
      setIsOpen(false);
    },
    isOpen,
  );

  const commitText = () => {
    if (text.trim() === '') {
      setInputError(undefined);
      if (value !== null) onChange(null);
      return;
    }
    const iso = parseDisplayDate(text, locale);
    if (!iso) {
      setInputError(`Enter a valid date (${pattern})`);
      onInvalidInput?.('format');
      return;
    }
    if (!isDateInRange(iso, min, max)) {
      setInputError('Date is outside the allowed range');
      onInvalidInput?.('range');
      return;
    }
    setInputError(undefined);
    setText(formatDisplayDate(iso, locale));
    if (iso !== value) onChange(iso);
  };

  const closeCalendar = () => {
    setIsOpen(false);
    toggleRef.current?.focus();
  };

  const shownError = error ?? inputError;

  return (
    <FormField
      label={label}
      id={id}
      helperText={helperText ?? `Format: ${pattern}`}
      error={shownError}
      required={required}
      hideLabel={hideLabel}
      className={className}
    >
      {(control) => (
        <div ref={rootRef} className={styles.root}>
          <div
            className={cn(
              inputStyles.control,
              shownError && inputStyles.invalid,
              disabled && inputStyles.disabled,
            )}
          >
            <input
              {...control}
              name={name}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder={pattern}
              value={text}
              required={required}
              disabled={disabled}
              className={inputStyles.input}
              onChange={(event) => {
                setText(event.target.value);
              }}
              onBlur={(event) => {
                commitText();
                onBlur?.(event);
              }}
              onKeyDown={(event) => {
                if (event.key === KEYS.ENTER) commitText();
              }}
            />
            <button
              ref={toggleRef}
              type="button"
              className={inputStyles.affixButton}
              aria-label="Choose date"
              aria-haspopup="dialog"
              aria-expanded={isOpen}
              disabled={disabled}
              onClick={() => {
                setIsOpen((open) => !open);
              }}
            >
              <CalendarDays aria-hidden="true" />
            </button>
          </div>
          {isOpen && (
            <div
              role="dialog"
              aria-modal="false"
              aria-label="Choose date"
              className={styles.popover}
            >
              <Calendar
                value={value}
                min={min}
                max={max}
                locale={locale}
                weekStartsOn={weekStartsOn}
                focusOnMount
                onClose={closeCalendar}
                onSelect={(iso) => {
                  setInputError(undefined);
                  setText(formatDisplayDate(iso, locale));
                  onChange(iso);
                  closeCalendar();
                }}
              />
            </div>
          )}
        </div>
      )}
    </FormField>
  );
}
