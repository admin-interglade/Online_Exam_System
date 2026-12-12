/**
 * Registration-fee payment (ticket "Student pays registration fee"). Contract in
 * docs/api-contracts/registration-payment.md. The backend is the only authority on amounts,
 * coupons and whether a fee is paid; nothing here is ever decided by the browser or the gateway.
 *
 * Amounts are plain numbers in the currency's main unit (1180 = ₹1,180.00), as in the ticket.
 */

/**
 * `PENDING`: not paid yet, or a payment is still being confirmed. `SUCCESS`: paid and verified.
 * `FAILED`: the last payment failed. `REFUNDED`: the fee was paid and then refunded.
 * `UNKNOWN`: a status this version of the app doesn't know; the page offers no payment action.
 */
export type FeePaymentStatus =
  'PENDING' | 'SUCCESS' | 'FAILED' | 'ABANDONED' | 'REFUNDED' | 'UNKNOWN';

/**
 * Status of one payment attempt (verify and status responses). `ABANDONED`: the backend
 * confirmed, after its timeout, that an unfinished payment did not succeed.
 */
export type AttemptStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'ABANDONED';

/** `GET /student/registration-fee`. */
export interface RegistrationFee {
  baseAmount: number;
  /** Null when the backend sends no tax line. */
  taxAmount: number | null;
  /** Null or 0 when no discount applies. */
  discountAmount: number | null;
  /** Authoritative amount to pay; never recalculated in the browser. */
  totalAmount: number;
  /** ISO 4217, e.g. "INR". */
  currency: string;
  paymentStatus: FeePaymentStatus;
  /** Latest payment id, when the backend includes it (lets a returning student see its status). */
  paymentId: string | null;
  /** The exam cycle the fee applies to, when the backend includes it (sent with coupons). */
  examCycleId: string | null;
  /**
   * The student's unfinished payment attempt, wherever it was started (another tab or device).
   * Pay Now continues it with its idempotency key instead of creating a second order (M16).
   * Null when there is none, or when the backend does not send it.
   */
  openOrder: OpenPaymentOrder | null;
}

/** An unfinished payment attempt the backend holds for the student. */
export interface OpenPaymentOrder {
  paymentId: string;
  /** The key create-order was called with; reusing it returns the same order. */
  idempotencyKey: string;
  /** The coupon the order was priced with (normalized), or null. */
  couponCode: string | null;
  amount: number;
  currency: string;
  /** True once a gateway order exists, so a checkout may already have been opened. */
  gatewayOrderCreated: boolean;
}

/** `POST /student/registration-fee/validate-coupon`: the backend's revised amounts. */
export interface CouponQuote {
  /** The code as the student entered it (normalized), sent again with the order. */
  couponCode: string;
  discountAmount: number;
  totalAmount: number;
  /** Currency of the revised amounts, when the backend includes it. */
  currency: string | null;
}

/** `POST /student/registration-fee/create-order`: what the gateway checkout needs. */
export interface PaymentOrder {
  /** OES payment id (e.g. "PAY-1001"). */
  paymentId: string;
  /** Gateway order id created by the backend; null when no checkout is needed. */
  orderId: string | null;
  amount: number;
  currency: string;
  /** Public gateway key (never a secret); null when the backend did not send one. */
  gatewayKey: string | null;
  /** False when the backend needs no checkout (e.g. it reconciled the payment itself). */
  checkoutRequired: boolean;
}

/** What the gateway's checkout reported; forwarded to the backend for verification only. */
export interface GatewayPaymentResult {
  gatewayOrderId: string;
  gatewayPaymentId: string;
  signature: string | null;
}

/** `POST /payments/verify` request. */
export interface VerifyPaymentRequest extends GatewayPaymentResult {
  paymentId: string;
}

/** `POST /payments/verify` response. */
export interface PaymentVerification {
  paymentStatus: AttemptStatus;
  /** e.g. "ACTIVE"; null when the backend didn't say. */
  accountStatus: string | null;
  /** True only when the backend confirms exam access is unlocked; null when not stated. */
  examAccess: boolean | null;
}

/** `GET /student/registration-fee/status/:paymentId`. */
export interface PaymentStatusDetails extends PaymentVerification {
  paymentId: string;
  amount: number | null;
  currency: string | null;
  gatewayPaymentId: string | null;
  /** ISO 8601 instant; null until paid. */
  paidAt: string | null;
  /** Whether the student may retry this payment; null when not stated. */
  retryAllowed: boolean | null;
  /** The backend's user-readable message, e.g. why a payment failed. */
  message: string | null;
}

/** Payment history statuses (`UNKNOWN`: a status this version of the app doesn't know). */
export type PaymentHistoryStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'REFUNDED' | 'UNKNOWN';

/** One row of `GET /student/payments`. Only the student's own payments are returned. */
export interface PaymentHistoryItem {
  paymentId: string;
  /** Unique receipt/invoice number; null until the backend has generated the receipt. */
  receiptNumber: string | null;
  amount: number;
  currency: string;
  status: PaymentHistoryStatus;
  /** ISO 8601; null when not provided. */
  paymentDate: string | null;
  /** True only when the backend says the PDF receipt can be downloaded now. */
  receiptAvailable: boolean;
}

export interface PaymentHistoryPage {
  payments: PaymentHistoryItem[];
  pagination: { page: number; limit: number; total: number };
}

/** A downloaded receipt, ready to save. */
export interface ReceiptFile {
  blob: Blob;
  fileName: string;
}
