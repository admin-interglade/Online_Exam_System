import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { PAYMENT_RECONCILIATION_ENDPOINTS } from '@/services/endpoints';
import {
  type Coded,
  type InvestigationStatus,
  type Mismatch,
  type MismatchType,
  type Money,
  type Paged,
  type PageInfo,
  type PaymentRecordStatus,
  type ReconciliationRun,
  type ReconciliationRunRequestResult,
  type ReconciliationRunStatus,
} from '@/types/payment-reconciliation';

type UnknownRecord = Record<string, unknown>;

export const RECONCILIATION_QUERY_KEY = ['admin', 'payments', 'reconciliation'] as const;

export function reconciliationRunsQueryKey(page: number, pageSize: number) {
  return [...RECONCILIATION_QUERY_KEY, 'runs', { page, pageSize }] as const;
}

export function mismatchesQueryKey(runId: string, page: number, pageSize: number) {
  return [...RECONCILIATION_QUERY_KEY, 'mismatches', runId, { page, pageSize }] as const;
}

/*
 * Narrowing parsers. Only whitelisted fields are copied: gateway credentials, webhook signatures
 * or raw gateway payloads are never kept even if a response carried them. Required fields (ids,
 * statuses) that are missing make the page show its error state; optional values become null and
 * are shown as "Not available", never as 0.
 */

class ShapeError extends Error {}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function requiredText(value: unknown): string {
  const result = optionalText(value);
  if (result === null) throw new ShapeError();
  return result;
}

function optionalCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/** Amounts may be negative (a discrepancy) and may arrive as decimal strings. */
function optionalAmount(value: unknown): number | null {
  const parsed =
    typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

function optionalCurrency(value: unknown): string | null {
  const code = optionalText(value)?.toUpperCase() ?? null;
  return code && /^[A-Z]{3}$/.test(code) ? code : null;
}

function optionalInstant(value: unknown): string | null {
  const iso = optionalText(value);
  return iso && !Number.isNaN(Date.parse(iso)) ? iso : null;
}

function coded<T extends string>(
  value: unknown,
  known: readonly T[],
  aliases: Readonly<Record<string, T>> = {},
): Coded<T> | null {
  const raw = optionalText(value)?.toUpperCase();
  if (!raw) return null;
  const match = known.find((code) => code === raw) ?? aliases[raw] ?? null;
  return { known: match, raw };
}

function messages(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const message = isRecord(item) ? optionalText(item.message) : optionalText(item);
    return message ? [message] : [];
  });
}

const RUN_STATUSES: readonly ReconciliationRunStatus[] = [
  'SUCCESS',
  'PARTIAL',
  'FAILED',
  'IN_PROGRESS',
];
/** Common spellings of the same run states (documented in the API contract). */
const RUN_STATUS_ALIASES: Readonly<Record<string, ReconciliationRunStatus>> = {
  COMPLETED: 'SUCCESS',
  SUCCEEDED: 'SUCCESS',
  PARTIALLY_SUCCESSFUL: 'PARTIAL',
  PARTIALLY_COMPLETED: 'PARTIAL',
  COMPLETED_WITH_ERRORS: 'PARTIAL',
  RUNNING: 'IN_PROGRESS',
  QUEUED: 'IN_PROGRESS',
  PENDING: 'IN_PROGRESS',
  ACCEPTED: 'IN_PROGRESS',
  STARTED: 'IN_PROGRESS',
};

const PAYMENT_STATUSES: readonly PaymentRecordStatus[] = [
  'PENDING',
  'SUCCESS',
  'FAILED',
  'REFUNDED',
];

const MISMATCH_TYPES: readonly MismatchType[] = [
  'MISSING_TRANSACTION',
  'AMOUNT_MISMATCH',
  'DUPLICATE',
  'STATUS_MISMATCH',
  'SETTLEMENT_MISMATCH',
];
const MISMATCH_TYPE_ALIASES: Readonly<Record<string, MismatchType>> = {
  MISSING: 'MISSING_TRANSACTION',
  MISSING_INTERNAL: 'MISSING_TRANSACTION',
  MISSING_GATEWAY: 'MISSING_TRANSACTION',
  MISSING_IN_GATEWAY: 'MISSING_TRANSACTION',
  MISSING_INTERNAL_RECORD: 'MISSING_TRANSACTION',
  DUPLICATE_RECORD: 'DUPLICATE',
  DUPLICATE_TRANSACTION: 'DUPLICATE',
  SETTLEMENT_DISCREPANCY: 'SETTLEMENT_MISMATCH',
  STATUS_DISCREPANCY: 'STATUS_MISMATCH',
};

const INVESTIGATION_STATUSES: readonly InvestigationStatus[] = ['OPEN', 'UNDER_REVIEW', 'RESOLVED'];
const INVESTIGATION_ALIASES: Readonly<Record<string, InvestigationStatus>> = {
  IN_REVIEW: 'UNDER_REVIEW',
  INVESTIGATING: 'UNDER_REVIEW',
  CLOSED: 'RESOLVED',
};

function money(value: unknown, fallbackCurrency: unknown): Money | null {
  if (isRecord(value)) {
    const amount = optionalAmount(value.amount);
    const currency = optionalCurrency(value.currency) ?? optionalCurrency(fallbackCurrency);
    return amount !== null && currency ? { amount, currency } : null;
  }
  const amount = optionalAmount(value);
  const currency = optionalCurrency(fallbackCurrency);
  return amount !== null && currency ? { amount, currency } : null;
}

export function readRun(value: unknown): ReconciliationRun {
  if (!isRecord(value)) throw new ShapeError();
  const status = coded(value.status, RUN_STATUSES, RUN_STATUS_ALIASES);
  if (!status) throw new ShapeError();
  const totals = isRecord(value.totals) ? value.totals : value;
  const period = isRecord(value.period) ? value.period : value;
  return {
    id: requiredText(value.id ?? value.runId),
    executedAt: optionalInstant(value.executedAt ?? value.startedAt),
    periodStart: optionalText(period.periodStart ?? period.from ?? period.start),
    periodEnd: optionalText(period.periodEnd ?? period.to ?? period.end),
    status,
    trigger: optionalText(value.trigger),
    totals: {
      processed: optionalCount(totals.processed ?? totals.totalTransactions),
      matched: optionalCount(totals.matched),
      mismatched: optionalCount(totals.mismatched ?? totals.mismatches),
      missing: optionalCount(totals.missing),
      unresolved: optionalCount(totals.unresolved ?? value.unresolvedMismatches),
    },
    amountDiscrepancy: money(value.amountDiscrepancy, value.currency),
    errors: messages(value.errors),
    warnings: messages(value.warnings),
  };
}

export function readMismatch(value: unknown): Mismatch {
  if (!isRecord(value)) throw new ShapeError();
  const type = coded(value.type ?? value.mismatchType, MISMATCH_TYPES, MISMATCH_TYPE_ALIASES);
  if (!type) throw new ShapeError();
  const rawType = type.raw;
  return {
    id: requiredText(value.id),
    type,
    missingFrom:
      optionalText(value.missingFrom) ??
      (rawType === 'MISSING_INTERNAL' || rawType === 'MISSING_INTERNAL_RECORD'
        ? 'INTERNAL'
        : rawType === 'MISSING_GATEWAY' || rawType === 'MISSING_IN_GATEWAY'
          ? 'GATEWAY'
          : null),
    internalReference: optionalText(value.internalReference ?? value.paymentId),
    gatewayReference: optionalText(
      value.gatewayReference ?? value.gatewayTransactionId ?? value.gatewayOrderId,
    ),
    internalAmount: optionalAmount(value.internalAmount),
    gatewayAmount: optionalAmount(value.gatewayAmount),
    currency: optionalCurrency(value.currency),
    internalStatus: coded(value.internalStatus, PAYMENT_STATUSES),
    gatewayStatus: optionalText(value.gatewayStatus),
    detectedAt: optionalInstant(value.detectedAt ?? value.reconciledAt),
    investigationStatus: coded(
      value.investigationStatus ?? value.resolutionStatus,
      INVESTIGATION_STATUSES,
      INVESTIGATION_ALIASES,
    ),
    reason: optionalText(value.reason),
    resolutionNotes: optionalText(value.resolutionNotes ?? value.resolution),
  };
}

function readPageInfo(value: unknown): PageInfo | null {
  if (!isRecord(value)) return null;
  const page = optionalCount(value.page);
  const pageSize = optionalCount(value.pageSize);
  const totalItems = optionalCount(value.totalItems);
  const totalPages = optionalCount(value.totalPages);
  return page !== null && pageSize !== null && totalItems !== null && totalPages !== null
    ? { page, pageSize, totalItems, totalPages }
    : null;
}

/**
 * Accepts the API convention `{ data: [...], meta: { pagination } }` and the paged-object form
 * `{ data: { items, page } }` used by other admin lists. Item order is kept as sent.
 */
function readPaged<T>(payload: unknown, what: string, readItem: (item: unknown) => T): Paged<T> {
  try {
    if (!isRecord(payload)) throw new ShapeError();
    const { data } = payload;
    if (Array.isArray(data)) {
      const meta = isRecord(payload.meta) ? payload.meta.pagination : undefined;
      return { items: data.map(readItem), page: readPageInfo(meta) };
    }
    if (isRecord(data) && Array.isArray(data.items)) {
      return {
        items: data.items.map(readItem),
        page: readPageInfo(data.page ?? data.pagination),
      };
    }
    throw new ShapeError();
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
    }
    throw error;
  }
}

export function parseRunsPage(payload: unknown): Paged<ReconciliationRun> {
  return readPaged(payload, 'reconciliation runs', readRun);
}

export function parseMismatchesPage(payload: unknown): Paged<Mismatch> {
  return readPaged(payload, 'reconciliation mismatches', readMismatch);
}

/** The run request's answer: a full run, or just its id and status. Never assumed complete. */
export function parseRunRequestResult(payload: unknown): ReconciliationRunRequestResult {
  const data = isRecord(payload) && isRecord(payload.data) ? payload.data : {};
  let run: ReconciliationRun | null = null;
  try {
    run = readRun(data);
  } catch {
    run = null;
  }
  return {
    run,
    runId: run?.id ?? optionalText(data.runId ?? data.id),
    status: run?.status ?? coded(data.status, RUN_STATUSES, RUN_STATUS_ALIASES),
  };
}

/**
 * Organization Admin reconciliation. Read-only apart from starting a run: there is no API to
 * resolve or change a mismatch, so none is offered.
 */
export const reconciliationService = {
  async fetchRuns(
    query: { page: number; pageSize: number },
    signal?: AbortSignal,
  ): Promise<Paged<ReconciliationRun>> {
    const payload = await http.get<unknown>(PAYMENT_RECONCILIATION_ENDPOINTS.runs, {
      params: query,
      signal,
    });
    return parseRunsPage(payload);
  },

  async fetchMismatches(
    runId: string,
    query: { page: number; pageSize: number },
    signal?: AbortSignal,
  ): Promise<Paged<Mismatch>> {
    const payload = await http.get<unknown>(PAYMENT_RECONCILIATION_ENDPOINTS.mismatches(runId), {
      params: query,
      signal,
    });
    return parseMismatchesPage(payload);
  },

  /** One idempotency key per confirmed request, so a network retry never starts two runs. */
  async startRun(idempotencyKey: string): Promise<ReconciliationRunRequestResult> {
    const payload = await http.post<unknown>(
      PAYMENT_RECONCILIATION_ENDPOINTS.run,
      {},
      {
        headers: { 'Idempotency-Key': idempotencyKey },
      },
    );
    return parseRunRequestResult(payload);
  },
};
