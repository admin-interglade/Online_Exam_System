/**
 * Payment reconciliation (ticket "Payment webhooks and daily reconciliation"), Organization Admin.
 * Response shapes are the frontend's reading of the ticket, PENDING BACKEND CONFIRMATION
 * (docs/api-contracts/payment-reconciliation.md). Every number shown comes from the backend:
 * nothing is totalled, matched or judged in the browser.
 */

/** Run state. Anything else the backend sends is shown by name with a neutral badge. */
export type ReconciliationRunStatus = 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'IN_PROGRESS';

/** Payment statuses (PENDING until the backend confirms a final state). */
export type PaymentRecordStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'REFUNDED';

export type MismatchType =
  | 'MISSING_TRANSACTION'
  | 'AMOUNT_MISMATCH'
  | 'DUPLICATE'
  | 'STATUS_MISMATCH'
  | 'SETTLEMENT_MISMATCH';

export type InvestigationStatus = 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED';

/** A value the backend may send outside the known set: kept as `{ known: null, raw }`. */
export interface Coded<T extends string> {
  known: T | null;
  /** The backend's own code, shown (humanized) when `known` is null. */
  raw: string;
}

export interface Money {
  amount: number;
  currency: string;
}

export interface ReconciliationRun {
  id: string;
  /** ISO 8601; null while a queued run has not started. */
  executedAt: string | null;
  /** Reconciliation period, ISO dates or instants; null when not provided. */
  periodStart: string | null;
  periodEnd: string | null;
  status: Coded<ReconciliationRunStatus>;
  /** 'SCHEDULED' | 'MANUAL' or another backend value; null when not provided. */
  trigger: string | null;
  /** Counts exactly as reported; null = not provided (never shown as 0). */
  totals: {
    processed: number | null;
    matched: number | null;
    mismatched: number | null;
    missing: number | null;
    /** Mismatches still OPEN or UNDER_REVIEW. */
    unresolved: number | null;
  };
  /** Net amount discrepancy for the run, as reported. */
  amountDiscrepancy: Money | null;
  errors: string[];
  warnings: string[];
}

export interface Mismatch {
  id: string;
  type: Coded<MismatchType>;
  /** Missing transactions: which side lacks it ('INTERNAL' | 'GATEWAY'), when stated. */
  missingFrom: string | null;
  internalReference: string | null;
  gatewayReference: string | null;
  internalAmount: number | null;
  gatewayAmount: number | null;
  currency: string | null;
  internalStatus: Coded<PaymentRecordStatus> | null;
  gatewayStatus: string | null;
  detectedAt: string | null;
  investigationStatus: Coded<InvestigationStatus> | null;
  reason: string | null;
  resolutionNotes: string | null;
}

export interface PageInfo {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface Paged<T> {
  items: T[];
  /** Null when the backend returned the whole list without pagination. */
  page: PageInfo | null;
}

/** `POST …/reconciliation/run` result: accepted (in progress) or already finished. */
export interface ReconciliationRunRequestResult {
  /** The created run, when the backend returns it. */
  run: ReconciliationRun | null;
  runId: string | null;
  status: Coded<ReconciliationRunStatus> | null;
}
