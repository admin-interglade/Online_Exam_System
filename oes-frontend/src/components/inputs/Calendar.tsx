import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { IconButton } from '@/components/buttons/IconButton';
import { KEYS } from '@/constants/keyboard';
import { cn } from '@/utils/class-names';
import {
  addDays,
  addMonths,
  formatLongDate,
  formatMonthYear,
  getCalendarWeeks,
  getWeekdayLabels,
  isDateInRange,
  parseIsoDate,
  startOfWeek,
  todayIso,
  toIsoDate,
  type WeekStart,
} from '@/utils/date';

import styles from './Calendar.module.css';

const DAYS_PER_WEEK = 7;
const MONTHS_PER_YEAR = 12;

export interface CalendarProps {
  value: string | null;
  onSelect: (iso: string) => void;
  /** Escape pressed inside the grid. */
  onClose?: () => void;
  min?: string | null;
  max?: string | null;
  locale?: string;
  weekStartsOn?: WeekStart;
  /** Focus the active day on mount (used when opened as a popover). */
  focusOnMount?: boolean;
}

/** Month grid following the APG date-picker grid pattern (roving tabindex). */
export function Calendar({
  value,
  onSelect,
  onClose,
  min,
  max,
  locale,
  weekStartsOn = 0,
  focusOnMount = false,
}: CalendarProps) {
  // With no value, open on today, or on the nearest allowed date when today is out of range.
  const [focused, setFocused] = useState<Date>(() => {
    const today = todayIso();
    const start = value ?? (max && today > max ? max : min && today < min ? min : today);
    return parseIsoDate(start) ?? new Date();
  });
  const gridRef = useRef<HTMLTableElement>(null);
  const shouldFocusRef = useRef(focusOnMount);
  const focusedIso = toIsoDate(focused);
  const today = todayIso();
  const weeks = getCalendarWeeks(focused, weekStartsOn);
  const weekdays = getWeekdayLabels(locale, weekStartsOn);

  useEffect(() => {
    if (!shouldFocusRef.current) return;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${focusedIso}"]`)?.focus();
  }, [focusedIso]);

  const moveFocus = (next: Date) => {
    shouldFocusRef.current = true;
    setFocused(next);
  };

  // Month buttons keep focus on themselves rather than jumping into the grid.
  const changeMonth = (step: number) => {
    shouldFocusRef.current = false;
    setFocused(addMonths(focused, step));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    const monthStep = event.shiftKey ? MONTHS_PER_YEAR : 1;
    const moves: Partial<Record<string, () => Date>> = {
      [KEYS.ARROW_LEFT]: () => addDays(focused, -1),
      [KEYS.ARROW_RIGHT]: () => addDays(focused, 1),
      [KEYS.ARROW_UP]: () => addDays(focused, -DAYS_PER_WEEK),
      [KEYS.ARROW_DOWN]: () => addDays(focused, DAYS_PER_WEEK),
      [KEYS.PAGE_UP]: () => addMonths(focused, -monthStep),
      [KEYS.PAGE_DOWN]: () => addMonths(focused, monthStep),
      [KEYS.HOME]: () => startOfWeek(focused, weekStartsOn),
      [KEYS.END]: () => addDays(startOfWeek(focused, weekStartsOn), DAYS_PER_WEEK - 1),
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      moveFocus(move());
    } else if (event.key === KEYS.ESCAPE && onClose) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  const title = formatMonthYear(focused, locale);

  return (
    <div className={styles.calendar}>
      <div className={styles.header}>
        <IconButton
          size="sm"
          icon={<ChevronLeft aria-hidden="true" />}
          aria-label="Previous month"
          onClick={() => {
            changeMonth(-1);
          }}
        />
        <h2 className={styles.title} aria-live="polite">
          {title}
        </h2>
        <IconButton
          size="sm"
          icon={<ChevronRight aria-hidden="true" />}
          aria-label="Next month"
          onClick={() => {
            changeMonth(1);
          }}
        />
      </div>
      <table
        ref={gridRef}
        role="grid"
        aria-label={title}
        className={styles.grid}
        onKeyDown={handleKeyDown}
      >
        <thead>
          <tr>
            {weekdays.map((weekday) => (
              <th key={weekday.long} scope="col" abbr={weekday.long} className={styles.weekday}>
                {weekday.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={toIsoDate(week[0] ?? focused)}>
              {week.map((day) => {
                const iso = toIsoDate(day);
                const selected = iso === value;
                const outside = day.getMonth() !== focused.getMonth();
                const unavailable = !isDateInRange(iso, min, max);
                return (
                  <td key={iso} role="gridcell" aria-selected={selected} className={styles.cell}>
                    <button
                      type="button"
                      data-date={iso}
                      tabIndex={iso === focusedIso ? 0 : -1}
                      aria-label={formatLongDate(day, locale)}
                      aria-current={iso === today ? 'date' : undefined}
                      aria-disabled={unavailable || undefined}
                      className={cn(
                        styles.day,
                        selected && styles.selected,
                        outside && styles.outside,
                        iso === today && styles.today,
                      )}
                      onClick={() => {
                        if (unavailable) return;
                        onSelect(iso);
                      }}
                    >
                      {day.getDate()}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
