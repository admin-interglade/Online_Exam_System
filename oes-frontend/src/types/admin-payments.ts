/**
 * Payment management, refunds and revenue (ticket "Failed/abandoned/duplicate payments and
 * refunds"), Organization Admin. Contract in docs/api-contracts/payment-management.md. The
 * backend decides eligibility, balances and statuses; the browser shows them and never
 * calculates totals.
 */
import { type Coded } from './payment-reconciliation';

export type { Coded };

export type AdminPaymentStatus =
  'PENDING' | 'SUCCESS' | 'FAILED' | 'ABANDONED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';

export type PaymentRefundStatus =
  'NOT_APPLICABLE' | 'NOT_REFUNDED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';

export type RefundStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

export interface AdminPaymentSummary {
  paymentId: string;
  studentId: string;
  studentName: string | null;
  amount: number;
  currency: string;
  paymentStatus: Coded<AdminPaymentStatus>;
  refundStatus: Coded<PaymentRefundStatus> | null;
  gatewayTransactionId: string | null;
  /** Safe, user-readable reason from the backend. */
  failureReason: string | null;
  paymentDate: string | null;
  examCycleId: string | null;
  /** The student may retry this payment (they retry it from their own payment page). */
  retryAllowed: boolean;
  /** The backend allows a refund to be initiated now. */
  refundAllowed: boolean;
}

export interface PaymentAttempt {
  id: string;
  status: Coded<AdminPaymentStatus> | null;
  amount: number | null;
  gatewayOrderId: string | null;
  gatewayTransactionId: string | null;
  failureReason: string | null;
  at: string | null;
}

export interface PaymentStatusEvent {
  status: string;
  at: string | null;
  /** e.g. WEBHOOK, VERIFICATION, RECONCILIATION, ADMIN. */
  source: string | null;
  note: string | null;
}

export interface Refund {
  refundId: string;
  amount: number;
  status: Coded<RefundStatus>;
  reason: string | null;
  gatewayRefundId: string | null;
  requestedAt: string | null;
  requestedBy: string | null;
  completedAt: string | null;
}

export interface AdminPaymentDetails extends AdminPaymentSummary {
  capturedAmount: number | null;
  refundedAmount: number | null;
  refundableBalance: number | null;
  attempts: PaymentAttempt[];
  statusHistory: PaymentStatusEvent[];
  refunds: Refund[];
}

export interface AdminPaymentQuery {
  page: number;
  limit: number;
  paymentStatus: AdminPaymentStatus | null;
  refundStatus: PaymentRefundStatus | null;
  examCycleId: string;
  /** Student name or ID. */
  student: string;
  from: string | null;
  to: string | null;
}

export interface AdminPaymentPage {
  payments: AdminPaymentSummary[];
  total: number;
}

export interface RefundRequest {
  amount: number;
  reason: string;
  idempotencyKey: string;
}

export interface RefundRequestResult {
  refundId: string;
  paymentId: string;
  amount: number | null;
  status: Coded<RefundStatus>;
}

export interface RevenueReport {
  currency: string;
  grossCollections: number;
  successfulRefunds: number;
  netCollections: number;
  pendingRefunds: number | null;
  failedRefunds: number | null;
  from: string | null;
  to: string | null;
}

export interface RevenueQuery {
  from: string;
  to: string;
  examCycleId: string;
}
