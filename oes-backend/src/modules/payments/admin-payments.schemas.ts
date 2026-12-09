import { z } from 'zod';

import { PAGINATION } from '../../common/http/pagination.js';

import {
  ADMIN_PAYMENT_STATUSES,
  PAYMENT_REFUND_STATUSES,
  REFUND_STATUSES,
} from './admin-payments.rules.js';
import { isMoneyNumber } from './money.js';

/**
 * Organization Admin payment management API (oes-frontend/docs/api-contracts/
 * payment-management.md). Amounts are main units as JSON numbers (1180.5); dates in filters are
 * calendar days in the organization's time zone; instants are ISO-8601 UTC.
 */

const day = z.iso.date();
const amount = z.number();
const instant = z.string();
const examCycleId = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9 _./-]+$/, 'letters, digits, space, _ . / or -');

export const paymentListQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).default(PAGINATION.defaultPage),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.maxPageSize)
    .default(PAGINATION.defaultPageSize),
  paymentStatus: z.enum(ADMIN_PAYMENT_STATUSES).optional(),
  refundStatus: z.enum(PAYMENT_REFUND_STATUSES).optional(),
  examCycleId: examCycleId.optional(),
  /** Student name, email, mobile or id (case-insensitive contains; id exact). */
  student: z.string().trim().min(1).max(120).optional(),
  from: day.optional(),
  /** Inclusive. */
  to: day.optional(),
});
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;

export const paymentParamsSchema = z.object({ paymentId: z.uuid() });

const summaryFields = {
  paymentId: z.uuid(),
  studentId: z.uuid(),
  studentName: z.string().nullable(),
  purpose: z.enum(['REGISTRATION_FEE', 'EXAM_FEE']),
  amount,
  currency: z.string(),
  paymentStatus: z.enum(ADMIN_PAYMENT_STATUSES),
  refundStatus: z.enum(PAYMENT_REFUND_STATUSES),
  gatewayOrderId: z.string().nullable(),
  gatewayTransactionId: z.string().nullable(),
  failureReason: z.string().nullable(),
  paymentDate: instant,
  createdAt: instant,
  examCycleId: z.string().nullable(),
  receiptNumber: z.string().nullable(),
  retryAllowed: z.boolean(),
  refundAllowed: z.boolean(),
};

export const paymentSummarySchema = z.object(summaryFields).meta({ id: 'AdminPaymentSummary' });
export type PaymentSummaryDto = z.infer<typeof paymentSummarySchema>;

export const paymentPageSchema = z.object({
  payments: z.array(paymentSummarySchema),
  pagination: z.object({
    page: z.number().int(),
    limit: z.number().int(),
    total: z.number().int(),
  }),
});

const attemptSchema = z.object({
  attemptId: z.uuid(),
  paymentId: z.uuid(),
  status: z.enum(ADMIN_PAYMENT_STATUSES),
  amount,
  currency: z.string(),
  gatewayOrderId: z.string().nullable(),
  gatewayTransactionId: z.string().nullable(),
  failureReason: z.string().nullable(),
  createdAt: instant,
});

const statusEventSchema = z.object({
  status: z.string(),
  at: instant,
  source: z.string(),
  note: z.string().nullable(),
});

const refundSchema = z.object({
  refundId: z.uuid(),
  amount,
  currency: z.string(),
  status: z.enum(REFUND_STATUSES),
  reason: z.string(),
  gatewayRefundId: z.string().nullable(),
  failureReason: z.string().nullable(),
  requestedAt: instant,
  requestedBy: z.string().nullable(),
  completedAt: instant.nullable(),
});

export const paymentDetailSchema = z
  .object({
    ...summaryFields,
    capturedAmount: amount,
    refundedAmount: amount,
    pendingRefundAmount: amount,
    refundableBalance: amount,
    attemptHistory: z.array(attemptSchema),
    statusHistory: z.array(statusEventSchema),
    refunds: z.array(refundSchema),
  })
  .meta({ id: 'AdminPaymentDetail' });
export type PaymentDetailDto = z.infer<typeof paymentDetailSchema>;

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,160}$/;
const idempotencyKey = z
  .string()
  .regex(IDEMPOTENCY_KEY_PATTERN, '8–160 letters, digits, _ . : or -');

export const refundBodySchema = z.strictObject({
  amount: z
    .number()
    .positive()
    .refine(isMoneyNumber, 'at most two decimals')
    .refine((value) => value <= 9_999_999_999.99, 'too large'),
  reason: z.string().trim().min(5).max(500),
  idempotencyKey,
});
export type RefundBody = z.infer<typeof refundBodySchema>;

export const refundResultSchema = z.object({
  refundId: z.uuid(),
  paymentId: z.uuid(),
  amount,
  currency: z.string(),
  status: z.enum(REFUND_STATUSES),
});
export type RefundResultDto = z.infer<typeof refundResultSchema>;

export const revenueQuerySchema = z.strictObject({
  from: day.optional(),
  to: day.optional(),
  examCycleId: examCycleId.optional(),
});
export type RevenueQuery = z.infer<typeof revenueQuerySchema>;

export const revenueReportSchema = z
  .object({
    currency: z.string(),
    from: day,
    to: day,
    timeZone: z.string(),
    examCycleId: z.string().nullable(),
    grossCollections: amount,
    successfulRefunds: amount,
    netCollections: amount,
    pendingRefunds: amount,
    failedRefunds: amount,
  })
  .meta({ id: 'AdminRevenueReport' });
export type RevenueReportDto = z.infer<typeof revenueReportSchema>;
