/**
 * Pure calendar-date helpers. Dates travel through the app as ISO "YYYY-MM-DD" strings
 * (no time zone), and are converted to local Date objects only for display and maths.
 */

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_PER_WEEK = 7;

/** 0 = Sunday … 6 = Saturday, matching Date#getDay. */
export type WeekStart = 0 | 1 | 2 | 3 | 4 | 5 | 6;

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

/** Builds a local Date, returning null when the parts do not form a real calendar day. */
function buildDate(year: number, month: number, day: number): Date | null {
  const date = new Date(year, month - 1, day);
  const valid =
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  return valid ? date : null;
}

/** Parses "YYYY-MM-DD" into a local Date, or null when malformed or not a real day. */
export function parseIsoDate(iso: string | null | undefined): Date | null {
  const match = iso ? ISO_DATE_PATTERN.exec(iso) : null;
  if (!match) return null;
  return buildDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

/** Formats a Date as "YYYY-MM-DD" using its local calendar day. */
export function toIsoDate(date: Date): string {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Today's local date as ISO. */
export function todayIso(): string {
  return toIsoDate(new Date());
}

const NUMERIC_DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
};

type DatePart = 'year' | 'month' | 'day';

/** Order of year/month/day in the locale's numeric date format, e.g. ["month","day","year"]. */
export function getDatePartOrder(locale?: string): DatePart[] {
  return new Intl.DateTimeFormat(locale, NUMERIC_DATE_OPTIONS)
    .formatToParts(new Date(2000, 0, 2))
    .map((part) => part.type)
    .filter((type): type is DatePart => type === 'year' || type === 'month' || type === 'day');
}

/** Human-readable input pattern for the locale, e.g. "MM/DD/YYYY" or "DD.MM.YYYY". */
export function getDateFormatPattern(locale?: string): string {
  const tokens: Record<DatePart, string> = { year: 'YYYY', month: 'MM', day: 'DD' };
  return new Intl.DateTimeFormat(locale, NUMERIC_DATE_OPTIONS)
    .formatToParts(new Date(2000, 0, 2))
    .map((part) =>
      part.type === 'year' || part.type === 'month' || part.type === 'day'
        ? tokens[part.type]
        : part.value,
    )
    .join('');
}

/** Formats an ISO date in the locale's numeric format; empty string when invalid. */
export function formatDisplayDate(iso: string | null | undefined, locale?: string): string {
  const date = parseIsoDate(iso);
  return date ? new Intl.DateTimeFormat(locale, NUMERIC_DATE_OPTIONS).format(date) : '';
}

/**
 * Parses user-typed text in the locale's numeric order (any separators) into ISO.
 * Returns null when the text is not a complete, real date.
 */
export function parseDisplayDate(text: string, locale?: string): string | null {
  const numbers = text.trim().split(/\D+/).filter(Boolean);
  const order = getDatePartOrder(locale);
  if (numbers.length !== order.length) return null;
  const parts: Partial<Record<DatePart, number>> = {};
  order.forEach((part, index) => {
    parts[part] = Number(numbers[index]);
  });
  const { year, month, day } = parts;
  if (year === undefined || month === undefined || day === undefined || year < 1000) return null;
  const date = buildDate(year, month, day);
  return date ? toIsoDate(date) : null;
}

/** True when `iso` is within the inclusive [min, max] range (bounds optional). */
export function isDateInRange(iso: string, min?: string | null, max?: string | null): boolean {
  // ISO calendar dates compare correctly as strings.
  return (!min || iso >= min) && (!max || iso <= max);
}

/** Returns a new Date `amount` days after `date`. */
export function addDays(date: Date, amount: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);
}

/** Returns a new Date `amount` months after `date`, clamping the day to the target month. */
export function addMonths(date: Date, amount: number): Date {
  const target = new Date(date.getFullYear(), date.getMonth() + amount, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(date.getDate(), lastDay));
  return target;
}

/** Start of the week containing `date`. */
export function startOfWeek(date: Date, weekStartsOn: WeekStart = 0): Date {
  const diff = (date.getDay() - weekStartsOn + DAYS_PER_WEEK) % DAYS_PER_WEEK;
  return addDays(date, -diff);
}

/** Weeks (rows of 7 dates) covering the month of `monthDate`, including spill-over days. */
export function getCalendarWeeks(monthDate: Date, weekStartsOn: WeekStart = 0): Date[][] {
  const first = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
  const last = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0);
  const weeks: Date[][] = [];
  let cursor = startOfWeek(first, weekStartsOn);
  while (cursor <= last) {
    const week: Date[] = [];
    for (let day = 0; day < DAYS_PER_WEEK; day += 1) {
      week.push(cursor);
      cursor = addDays(cursor, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** Narrow and long weekday names starting at `weekStartsOn`. */
export function getWeekdayLabels(
  locale?: string,
  weekStartsOn: WeekStart = 0,
): { short: string; long: string }[] {
  const shortFormat = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const longFormat = new Intl.DateTimeFormat(locale, { weekday: 'long' });
  // 2000-01-02 was a Sunday.
  return Array.from({ length: DAYS_PER_WEEK }, (_, index) => {
    const date = new Date(2000, 0, 2 + ((weekStartsOn + index) % DAYS_PER_WEEK));
    return { short: shortFormat.format(date), long: longFormat.format(date) };
  });
}

/** "March 2026"-style heading in the locale. */
export function formatMonthYear(date: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(date);
}

/** Full, screen-reader friendly date, e.g. "Monday, March 2, 2026". */
export function formatLongDate(date: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'full' }).format(date);
}
