import { type MoneyAmount, type ReportingPeriod } from '@/types/admin-dashboard';
import { formatZonedDateTime } from '@/utils/date-time';

/** `PARTIALLY_REFUNDED` → "Partially refunded". Backend codes are shown, never re-mapped. */
export function humanizeStatus(code: string): string {
  const words = code.toLowerCase().split('_').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function formatCount(value: number): string {
  return value.toLocaleString();
}

const asUtcDay = (day: string) => new Date(`${day}T00:00:00Z`);

/** "3 Dec 2026" or "30 Nov – 3 Dec 2026" for calendar days (no time-zone shift). */
export function formatPeriod(period: ReportingPeriod, locale?: string): string {
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  return period.from === period.to
    ? format.format(asUtcDay(period.from))
    : format.formatRange(asUtcDay(period.from), asUtcDay(period.to));
}

/** "3 Dec" for chart axes. */
export function formatShortDay(day: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(asUtcDay(day));
}

/** "₹1,000.50" per currency, joined; "—" when there is no money in the group. */
export function formatAmounts(amounts: readonly MoneyAmount[], locale?: string): string {
  if (amounts.length === 0) return '—';
  return amounts
    .map(({ currency, amount }) =>
      new Intl.NumberFormat(locale, { style: 'currency', currency }).format(Number(amount)),
    )
    .join(' + ');
}

export function formatInstant(iso: string, timeZone: string, locale?: string): string {
  return formatZonedDateTime(iso, timeZone, locale);
}
