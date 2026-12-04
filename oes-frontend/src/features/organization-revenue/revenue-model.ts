import {
  PAYMENT_STATUSES,
  type PaymentStatus,
  type Purpose,
  PURPOSES,
  type RevenueFilters,
  SCHOOL_SORTS,
  type SchoolSort,
  TRANSACTION_SORTS,
  type TransactionSort,
  TREND_PERIODS,
  type TrendPeriod,
} from '@/types/organization-revenue';

/*
 * URL model of the revenue dashboard: `?from&to&currency&purpose&schoolId&categoryId&method`
 * (shared filters) plus each section's own state (`groupBy`, `schoolSort`, `txStatus`, `txSort`,
 * `txPage`). Malformed values are ignored, so a hand-edited link falls back to the defaults; the
 * backend validates everything again.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURRENCY = /^[A-Z]{3}$/;
const METHOD = /^[a-z0-9_-]{1,30}$/;
const DAY_MS = 86_400_000;

export const NO_FILTERS: RevenueFilters = {
  range: null,
  currency: null,
  purpose: null,
  schoolId: null,
  categoryId: null,
  method: null,
};

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

export function readFilters(params: URLSearchParams): RevenueFilters {
  const from = params.get('from');
  const to = params.get('to');
  const range = from && to && DAY.test(from) && DAY.test(to) && from <= to ? { from, to } : null;
  const currency = params.get('currency');
  const category = params.get('categoryId');
  const school = params.get('schoolId');
  const method = params.get('method');
  return {
    range,
    currency: currency && CURRENCY.test(currency) ? currency : null,
    purpose: oneOf<Purpose>(params.get('purpose'), PURPOSES),
    schoolId: school && UUID.test(school) ? school : null,
    categoryId: category && (UUID.test(category) || category === 'UNASSIGNED') ? category : null,
    method: method && METHOD.test(method) ? method : null,
  };
}

/** Writes the shared filters; any filter change returns the transaction table to page 1. */
export function writeFilters(current: URLSearchParams, filters: RevenueFilters): URLSearchParams {
  const next = new URLSearchParams(current);
  const set = (key: string, value: string | null) => {
    if (value) next.set(key, value);
    else next.delete(key);
  };
  set('from', filters.range?.from ?? null);
  set('to', filters.range?.to ?? null);
  set('currency', filters.currency);
  set('purpose', filters.purpose);
  set('schoolId', filters.schoolId);
  set('categoryId', filters.categoryId);
  set('method', filters.method);
  next.delete('txPage');
  return next;
}

export function countActiveFilters(filters: RevenueFilters): number {
  return Object.values(filters).filter((value) => value !== null).length;
}

/** Draft period check before a request is made: both dates or neither, ordered, bounded. */
export function validateRange(
  from: string | null,
  to: string | null,
  maxRangeDays: number,
): string | null {
  if (!from && !to) return null;
  if (!from || !to) return 'Choose both a start and an end date, or neither.';
  if (to < from) return 'The end date must not be before the start date.';
  const days =
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
  if (days > maxRangeDays) return `Choose at most ${String(maxRangeDays)} days.`;
  return null;
}

export interface SectionState {
  groupBy: TrendPeriod;
  schoolSort: SchoolSort;
  txStatus: PaymentStatus | null;
  txSort: TransactionSort;
  txPage: number;
}

export function readSectionState(params: URLSearchParams): SectionState {
  const page = Number(params.get('txPage'));
  return {
    groupBy: oneOf(params.get('groupBy'), TREND_PERIODS) ?? 'day',
    schoolSort: oneOf(params.get('schoolSort'), SCHOOL_SORTS) ?? '-gross',
    txStatus: oneOf(params.get('txStatus'), PAYMENT_STATUSES),
    txSort: oneOf(params.get('txSort'), TRANSACTION_SORTS) ?? '-transactionDate',
    txPage: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}
