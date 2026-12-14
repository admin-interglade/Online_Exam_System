import { type DateRange } from '@/components/inputs/date-range';
import { ENGAGEMENT_CHANNELS, type EngagementChannel, type MetricsQuery } from '@/types/engagement';

/*
 * URL model of the engagement dashboard: `?campaignId&channel&from&to`. Malformed values are
 * ignored, so a hand-edited link falls back to the defaults; the server validates again (its range
 * limit is 366 days).
 */

export const MAX_RANGE_DAYS = 366;
export const DEFAULT_RANGE_DAYS = 30;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 86_400_000;

export interface DashboardFilters {
  campaignId: string | null;
  channel: EngagementChannel | null;
  range: DateRange | null;
}

export const NO_FILTERS: DashboardFilters = { campaignId: null, channel: null, range: null };

/** Today as `YYYY-MM-DD` in a time zone; the browser's zone when none is given or it is unknown. */
export function todayIn(timeZone: string | null, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone ?? undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function addDays(day: string, amount: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + amount * DAY_MS).toISOString().slice(0, 10);
}

export function lastDays(today: string, days: number): DateRange {
  return { from: addDays(today, 1 - days), to: today };
}

export function presetsFor(today: string) {
  return [
    { id: '7', label: 'Last 7 days', range: lastDays(today, 7) },
    { id: '30', label: 'Last 30 days', range: lastDays(today, 30) },
    { id: '90', label: 'Last 90 days', range: lastDays(today, 90) },
  ];
}

function validDay(value: string | null): value is string {
  return value !== null && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function readFilters(params: URLSearchParams): DashboardFilters {
  const from = params.get('from');
  const to = params.get('to');
  const campaign = params.get('campaignId');
  const channel = params.get('channel');
  const span =
    validDay(from) && validDay(to)
      ? Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1
      : 0;
  return {
    campaignId: campaign && UUID.test(campaign) ? campaign : null,
    channel: ENGAGEMENT_CHANNELS.find((item) => item === channel) ?? null,
    range:
      validDay(from) && validDay(to) && span >= 1 && span <= MAX_RANGE_DAYS ? { from, to } : null,
  };
}

export function writeFilters(filters: DashboardFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.campaignId) params.set('campaignId', filters.campaignId);
  if (filters.channel) params.set('channel', filters.channel);
  if (filters.range) {
    params.set('from', filters.range.from);
    params.set('to', filters.range.to);
  }
  return params;
}

/** Without a chosen period the server's own default applies (last 30 days in its time zone). */
export function toMetricsQuery(filters: DashboardFilters): MetricsQuery {
  return {
    campaignId: filters.campaignId,
    channel: filters.channel,
    from: filters.range?.from ?? null,
    to: filters.range?.to ?? null,
  };
}

export const hasActiveFilters = (filters: DashboardFilters): boolean =>
  filters.campaignId !== null || filters.channel !== null || filters.range !== null;

/** "2 Dec" for a calendar day, in UTC so the day never shifts. */
export function shortDay(day: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}
