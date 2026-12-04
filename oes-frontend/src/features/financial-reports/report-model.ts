import { readFilters as readRevenueFilters } from '@/features/organization-revenue/revenue-model';
import { REPORT_TYPES, type ReportFilters, type ReportType } from '@/types/financial-reports';
import { PAYMENT_STATUSES, type PaymentStatus } from '@/types/organization-revenue';

/*
 * URL model of the financial reports page:
 * `?report&from&to&currency&purpose&schoolId&categoryId&method&status&sort&page`.
 * The shared filters are read exactly as the revenue dashboard reads them, so a link copied
 * between the two pages means the same figures. Malformed values fall back to the defaults;
 * the backend validates everything again.
 */

export const NO_REPORT_FILTERS: ReportFilters = {
  range: null,
  currency: null,
  purpose: null,
  schoolId: null,
  categoryId: null,
  method: null,
  status: null,
};

/** Sort fields per report, as the backend accepts them. */
export const SORT_FIELDS: Record<ReportType, readonly string[]> = {
  TRANSACTIONS: ['transactionDate', 'amount', 'schoolName', 'status', 'studentName'],
  SCHOOL_PAYMENT_SUMMARY: [
    'schoolName',
    'gross',
    'net',
    'refunds',
    'collectedCount',
    'pendingAmount',
  ],
};

export const DEFAULT_SORT: Record<ReportType, string> = {
  TRANSACTIONS: '-transactionDate',
  SCHOOL_PAYMENT_SUMMARY: 'schoolName',
};

export interface ReportState {
  report: ReportType;
  filters: ReportFilters;
  sort: string;
  page: number;
}

function readSort(report: ReportType, value: string | null): string {
  if (!value) return DEFAULT_SORT[report];
  const field = value.replace(/^-/, '');
  return SORT_FIELDS[report].includes(field) ? value : DEFAULT_SORT[report];
}

export function readReportState(params: URLSearchParams): ReportState {
  const rawReport = params.get('report');
  const report = REPORT_TYPES.includes(rawReport as ReportType)
    ? (rawReport as ReportType)
    : 'TRANSACTIONS';
  const status = params.get('status');
  const page = Number(params.get('page'));
  return {
    report,
    filters: {
      ...readRevenueFilters(params),
      status:
        report === 'TRANSACTIONS' && PAYMENT_STATUSES.includes(status as PaymentStatus)
          ? (status as PaymentStatus)
          : null,
    },
    sort: readSort(report, params.get('sort')),
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

/** Writes the whole state; defaults are left out so links stay short. */
export function writeReportState(state: ReportState): URLSearchParams {
  const next = new URLSearchParams();
  if (state.report !== 'TRANSACTIONS') next.set('report', state.report);
  const { filters } = state;
  if (filters.range) {
    next.set('from', filters.range.from);
    next.set('to', filters.range.to);
  }
  const set = (key: string, value: string | null) => {
    if (value) next.set(key, value);
  };
  set('currency', filters.currency);
  set('purpose', filters.purpose);
  set('schoolId', filters.schoolId);
  set('categoryId', filters.categoryId);
  set('method', filters.method);
  if (state.report === 'TRANSACTIONS') set('status', filters.status);
  if (state.sort !== DEFAULT_SORT[state.report]) next.set('sort', state.sort);
  if (state.page > 1) next.set('page', String(state.page));
  return next;
}

export function countActiveFilters(filters: ReportFilters): number {
  return Object.values(filters).filter((value) => value !== null).length;
}

/** DataTable sort state <-> the API's `field` / `-field`. */
export function toSortState(sort: string) {
  return {
    columnId: sort.replace(/^-/, ''),
    direction: sort.startsWith('-') ? ('desc' as const) : ('asc' as const),
  };
}

export function fromSortState(
  report: ReportType,
  state: { columnId: string; direction: 'asc' | 'desc' } | null,
): string {
  if (!state) return DEFAULT_SORT[report];
  return `${state.direction === 'desc' ? '-' : ''}${state.columnId}`;
}
