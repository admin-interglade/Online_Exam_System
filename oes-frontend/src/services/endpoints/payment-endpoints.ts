/**
 * Student payment endpoints, as listed in the tickets "Student pays registration fee" and
 * "Payment receipt / invoice generation and payment history" (docs/api-contracts/). Paths are relative to VITE_API_BASE_URL. The
 * student is identified by the session cookie only: no student id is ever sent.
 */
export const PAYMENT_ENDPOINTS = {
  /** GET: fee breakdown (base, tax, discount, total, currency) and payment status. */
  registrationFee: '/student/registration-fee',
  /** POST { couponCode }: the backend's revised discount and total. */
  validateCoupon: '/student/registration-fee/validate-coupon',
  /** POST { couponCode? } with Idempotency-Key: creates or reuses a gateway order. */
  createOrder: '/student/registration-fee/create-order',
  /** POST: gateway references and signature for server-side verification. */
  verify: '/payments/verify',
  /** GET: the latest verified status of one payment. */
  status: (paymentId: string) =>
    `/student/registration-fee/status/${encodeURIComponent(paymentId)}`,
  /** GET ?page&limit: the student's own payments, latest first, with receipt availability. */
  history: '/student/payments',
  /** GET: the PDF receipt for one of the student's payments (application/pdf). */
  receipt: (paymentId: string) => `/student/payments/${encodeURIComponent(paymentId)}/receipt`,
  /** POST { email }: queue the existing receipt for email delivery again (202). */
  resendReceipt: (paymentId: string) =>
    `/student/payments/${encodeURIComponent(paymentId)}/resend-receipt`,
} as const;
