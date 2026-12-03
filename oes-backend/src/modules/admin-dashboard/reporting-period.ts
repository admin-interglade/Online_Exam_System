import { AppError } from '../../common/errors/app-error.js';
import { todayInTimeZone } from '../auth/index.js';

/**
 * Reporting periods of the Portal Admin dashboard. Every date is a calendar day (`YYYY-MM-DD`)
 * in the organization's time zone, and a period includes both of its days: `from` at 00:00 up to
 * the end of `to`. Weeks start on Monday (ISO 8601).
 */
export interface ReportingPeriod {
  /** First day, inclusive. */
  readonly from: string;
  /** Last day, inclusive. */
  readonly to: string;
}

/** The longest range one request may cover (a leap year). Keeps aggregate scans bounded. */
export const MAX_PERIOD_DAYS = 366;

const DAY_MS = 86_400_000;

function toUtcDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

function toDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Calendar days from `from` to `to`, counting both ends. */
export function daysInPeriod(period: ReportingPeriod): number {
  return (
    Math.round((toUtcDate(period.to).getTime() - toUtcDate(period.from).getTime()) / DAY_MS) + 1
  );
}

/** Today and the current Monday-to-today week in `timeZone`. */
export function currentPeriods(now: Date, timeZone: string) {
  const today = todayInTimeZone(now, timeZone);
  const date = toUtcDate(today);
  // getUTCDay(): Sunday = 0. Monday-based offset: Monday 0 … Sunday 6.
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  const weekStart = toDay(new Date(date.getTime() - sinceMonday * DAY_MS));
  return {
    today: { from: today, to: today } satisfies ReportingPeriod,
    currentWeek: { from: weekStart, to: today } satisfies ReportingPeriod,
  };
}

/**
 * The period a request asked for. Both dates or neither: without dates the current week is used.
 * Throws VALIDATION_FAILED (400) when only one date is given, `to` is before `from`, or the span
 * is longer than {@link MAX_PERIOD_DAYS}. The query schema has already checked the date format.
 */
export function resolvePeriod(
  query: { readonly from?: string | undefined; readonly to?: string | undefined },
  now: Date,
  timeZone: string,
): ReportingPeriod {
  const { from, to } = query;
  if (from === undefined && to === undefined) return currentPeriods(now, timeZone).currentWeek;
  if (from === undefined || to === undefined) {
    throw AppError.validation([
      { field: from === undefined ? 'from' : 'to', issue: 'give both from and to, or neither' },
    ]);
  }
  const period = { from, to };
  if (to < from) {
    throw AppError.validation([{ field: 'to', issue: 'must not be earlier than from' }]);
  }
  if (daysInPeriod(period) > MAX_PERIOD_DAYS) {
    throw AppError.validation([
      { field: 'to', issue: `the range may cover at most ${MAX_PERIOD_DAYS} days` },
    ]);
  }
  return period;
}
