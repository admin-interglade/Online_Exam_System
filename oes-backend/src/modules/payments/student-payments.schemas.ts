import { z } from 'zod';

import { emailSchema, text } from '../../common/validation/schemas.js';

/**
 * Student registration-fee payment, history and receipts (docs/payments-api.md; frontend
 * contract oes-frontend/docs/api-contracts/registration-payment.md). Amounts are MAIN units as
 * JSON numbers (1180 = INR 1,180.00), per the frontend contract.
 */

const amount = z.number().nonnegative();
const currency = z.string().regex(/^[A-Z]{3}$/);
const couponCode = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, "-" and "_" only');
const examCycleId = text(64);

/** A payment id in the path. Anything that is not one of the student's payments is a 404. */
export const paymentParamsSchema = z.object({ paymentId: z.string().min(1).max(64) });

export const noQuerySchema = z.strictObject({});

// --- fee -----------------------------------------------------------------------------------

export const registrationFeeSchema = z
  .object({
    baseAmount: amount,
    discountAmount: amount,
    totalAmount: amount,
    currency,
    paymentStatus: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED']),
    /** The latest payment (the paid one when there is one). */
    paymentId: z.uuid().nullable(),
    /** The exam cycle of the fee configuration; null when the organization default applies. */
    examCycleId: z.string().nullable(),
    /**
     * The student's unfinished payment attempt (CREATED or PENDING), or null. Any tab or device
     * continues it by calling create-order with this `idempotencyKey` and `couponCode`, which
     * returns the same order: one open order per student, never a second charge (M16).
     */
    openOrder: z
      .object({
        paymentId: z.uuid(),
        idempotencyKey: z.string(),
        couponCode: z.string().nullable(),
        amount,
        currency,
        /** True once a gateway order exists, i.e. a checkout may already have been opened. */
        gatewayOrderCreated: z.boolean(),
        createdAt: z.iso.datetime(),
      })
      .nullable(),
  })
  .meta({ id: 'RegistrationFee' });
export type RegistrationFeeDto = z.infer<typeof registrationFeeSchema>;

export const validateCouponBodySchema = z.strictObject({
  couponCode,
  examCycleId: examCycleId.optional(),
});
export type ValidateCouponBody = z.infer<typeof validateCouponBodySchema>;

export const couponQuoteSchema = z.object({
  couponCode: z.string(),
  discountType: z.enum(['PERCENTAGE', 'FLAT']),
  baseAmount: amount,
  discountAmount: amount,
  totalAmount: amount,
  currency,
});
export type CouponQuoteDto = z.infer<typeof couponQuoteSchema>;

// --- order ---------------------------------------------------------------------------------

export const createOrderBodySchema = z.strictObject({
  couponCode: couponCode.optional(),
  /** The FAILED or ABANDONED payment this order retries. */
  retryPaymentId: z.uuid().optional(),
  examCycleId: examCycleId.optional(),
});
export type CreateOrderBody = z.infer<typeof createOrderBodySchema>;

/** The `Idempotency-Key` header: one per payment attempt (the frontend sends a UUID). */
export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9_.:-]+$/);

export const paymentOrderSchema = z
  .object({
    paymentId: z.uuid(),
    orderId: z.string(),
    gatewayOrderId: z.string(),
    amount,
    currency,
    /** Public checkout key (never a secret). */
    gatewayKey: z.string(),
    checkoutRequired: z.boolean(),
  })
  .meta({ id: 'PaymentOrder' });
export type PaymentOrderDto = z.infer<typeof paymentOrderSchema>;

// --- verify and status ---------------------------------------------------------------------

export const verifyBodySchema = z.strictObject({
  paymentId: z.uuid(),
  gatewayOrderId: text(128),
  gatewayPaymentId: text(128),
  signature: text(256).optional(),
});
export type VerifyBody = z.infer<typeof verifyBodySchema>;

const attemptStatus = z.enum(['PENDING', 'SUCCESS', 'FAILED', 'ABANDONED']);

export const verificationSchema = z.object({
  paymentStatus: attemptStatus,
  accountStatus: z.string().nullable(),
  examAccess: z.boolean(),
});
export type VerificationDto = z.infer<typeof verificationSchema>;

export const paymentStatusSchema = verificationSchema
  .extend({
    paymentId: z.uuid(),
    amount,
    currency,
    gatewayPaymentId: z.string().nullable(),
    paidAt: z.string().nullable(),
    receiptNumber: z.string().nullable(),
    retryAllowed: z.boolean(),
    message: z.string().nullable(),
  })
  .meta({ id: 'PaymentStatus' });
export type PaymentStatusDto = z.infer<typeof paymentStatusSchema>;

// --- history and receipts ------------------------------------------------------------------

export const historyQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});
export type HistoryQuery = z.infer<typeof historyQuerySchema>;

export const historyItemSchema = z.object({
  paymentId: z.uuid(),
  receiptNumber: z.string().nullable(),
  amount,
  currency,
  status: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED']),
  paymentDate: z.string(),
  receiptAvailable: z.boolean(),
});

export const historySchema = z
  .object({
    payments: z.array(historyItemSchema),
    pagination: z.object({
      page: z.number().int(),
      limit: z.number().int(),
      total: z.number().int(),
    }),
  })
  .meta({ id: 'PaymentHistory' });
export type HistoryDto = z.infer<typeof historySchema>;

export const resendReceiptBodySchema = z.strictObject({ email: emailSchema });

export const resendReceiptResultSchema = z.object({
  paymentId: z.uuid(),
  status: z.literal('QUEUED'),
});

// --- webhook and dev helper ----------------------------------------------------------------

export const webhookParamsSchema = z.object({ gateway: z.string().min(1).max(40) });

export const webhookResultSchema = z.object({
  received: z.literal(true),
  duplicate: z.boolean(),
  applied: z.boolean(),
});

export const devCompleteParamsSchema = z.object({ orderId: z.string().min(1).max(128) });
export const devCompleteBodySchema = z.strictObject({
  outcome: z.enum(['captured', 'failed']).default('captured'),
});
export const devCompleteResultSchema = z.object({
  orderId: z.string(),
  paymentId: z.string(),
  signature: z.string(),
});
