import { z } from 'zod';

import {
  pageMetaSchema,
  paginationQuerySchema,
  sortQuerySchema,
} from '../../common/http/pagination.js';

import {
  PAYMENT_PURPOSES,
  PAYMENT_STATUSES,
  PURPOSE_FILTERS,
  STATUS_GROUPS,
  TREND_PERIODS,
  UNAVAILABLE_REASONS,
} from './organization-revenue.rules.js';

/** API contract of the Organization Admin revenue dashboard (ADR 0016). */

const dayField = z.iso.date();
const money = z
  .string()
  .regex(/^-?\d+\.\d{2}$/)
  .describe('Decimal amount, 2 places');

/**
 * Filters shared by every revenue endpoint. No organization id: the organization is the
 * session's. `schoolId` and `categoryId` are checked against the organization (400 otherwise).
 */
const filterFields = {
  from: dayField.optional(),
  to: dayField.optional(),
  /** ISO 4217. Amounts of different currencies are never added together. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'must be an ISO 4217 code, e.g. INR')
    .optional(),
  purpose: z.enum(PURPOSE_FILTERS).default('REGISTRATION_FEE'),
  schoolId: z.uuid().optional(),
  /** A category id, or `UNASSIGNED` for students without a category. */
  categoryId: z.union([z.uuid(), z.literal('UNASSIGNED')]).optional(),
  /** Gateway method as recorded (e.g. `upi`, `card`), or `unknown`. */
  method: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]{1,30}$/, 'letters, digits, - or _')
    .optional(),
};

export const revenueFilterQuerySchema = z.strictObject(filterFields);
export type RevenueFilterQuery = z.infer<typeof revenueFilterQuerySchema>;

export const trendsQuerySchema = z.strictObject({
  ...filterFields,
  period: z.enum(TREND_PERIODS).default('day'),
});
export type TrendsQuery = z.infer<typeof trendsQuerySchema>;

export const SCHOOL_SORT_FIELDS = [
  'name',
  'gross',
  'net',
  'refunds',
  'collectedCount',
  'pendingAmount',
] as const;

export const bySchoolQuerySchema = z.strictObject({
  ...filterFields,
  sort: sortQuerySchema(SCHOOL_SORT_FIELDS, '-gross'),
});
export type BySchoolQuery = z.infer<typeof bySchoolQuerySchema>;

export const TRANSACTION_SORT_FIELDS = [
  'transactionDate',
  'amount',
  'status',
  'studentName',
  'schoolName',
] as const;

export const transactionsQuerySchema = paginationQuerySchema
  .extend({
    ...filterFields,
    status: z.enum(PAYMENT_STATUSES).optional(),
    sort: sortQuerySchema(TRANSACTION_SORT_FIELDS, '-transactionDate'),
  })
  .strict();
export type TransactionsQuery = z.infer<typeof transactionsQuerySchema>;

export const noQuerySchema = z.strictObject({});

// --- responses ----------------------------------------------------------------------------------

const periodSchema = z.object({ from: z.string(), to: z.string() });

export const unavailableSchema = z
  .object({
    available: z.literal(false),
    reason: z.enum(Object.keys(UNAVAILABLE_REASONS) as [keyof typeof UNAVAILABLE_REASONS]),
    message: z.string(),
  })
  .meta({ id: 'RevenueUnavailable' });

const availableSchema = z.object({ available: z.literal(true) });
const availabilitySchema = z.union([availableSchema, unavailableSchema]);

/** What every response echoes so the screen can label its figures. */
const contextSchema = z.object({
  currency: z.string(),
  period: periodSchema,
  purpose: z.enum(PURPOSE_FILTERS),
  timeZone: z.string(),
});

export const optionsSchema = z
  .object({
    timeZone: z.string(),
    today: z.string(),
    defaultPeriod: periodSchema,
    maxRangeDays: z.number().int(),
    defaultCurrency: z.string(),
    currencies: z.array(z.string()),
    purposes: z.array(z.enum(PURPOSE_FILTERS)),
    defaultPurpose: z.enum(PURPOSE_FILTERS),
    statuses: z.array(z.enum(PAYMENT_STATUSES)),
    methods: z.array(z.string()),
    trendPeriods: z.array(z.enum(TREND_PERIODS)),
    schools: z.array(z.object({ id: z.uuid(), name: z.string(), isActive: z.boolean() })),
    categories: z.array(z.object({ id: z.uuid(), name: z.string(), isActive: z.boolean() })),
    widgets: z.object({
      summary: availableSchema,
      trends: availableSchema,
      bySchool: availableSchema,
      byCategory: availableSchema,
      paymentModes: availableSchema,
      paymentStatus: availableSchema,
      transactions: availableSchema,
      taxes: availabilitySchema,
      discounts: availabilitySchema,
      reconciliation: availabilitySchema,
    }),
    filters: z.object({
      examCycle: availabilitySchema,
      paymentMode: availabilitySchema,
      payerType: availabilitySchema,
    }),
  })
  .meta({ id: 'RevenueOptions' });

export const summarySchema = contextSchema
  .extend({
    gross: money,
    collectedCount: z.number().int(),
    refunds: money,
    refundCount: z.number().int(),
    net: money,
    taxes: unavailableSchema,
    /**
     * Payments in this view whose refunded amount has no dated refund record: not in `refunds`
     * (the refund date is unknown), reported so the gap is visible. Expected to be zero.
     */
    undatedRefunds: z.object({ count: z.number().int(), amount: money }),
  })
  .meta({ id: 'RevenueSummary' });

const trendPointSchema = z.object({
  key: z.string(),
  from: z.string(),
  to: z.string(),
  gross: money,
  collectedCount: z.number().int(),
  refunds: money,
  refundCount: z.number().int(),
  net: money,
});

export const trendsSchema = contextSchema
  .extend({
    groupBy: z.enum(TREND_PERIODS),
    examCycle: unavailableSchema,
    points: z.array(trendPointSchema),
  })
  .meta({ id: 'RevenueTrends' });

const breakdownFields = {
  gross: money,
  collectedCount: z.number().int(),
  refunds: money,
  refundCount: z.number().int(),
  net: money,
  pendingAmount: money,
  pendingCount: z.number().int(),
  failedAmount: money,
  failedCount: z.number().int(),
};

export const bySchoolSchema = contextSchema
  .extend({
    items: z.array(
      z.object({
        school: z.object({ id: z.uuid(), name: z.string(), isActive: z.boolean() }).nullable(),
        ...breakdownFields,
      }),
    ),
  })
  .meta({ id: 'RevenueBySchool' });

export const byCategorySchema = contextSchema
  .extend({
    discounts: unavailableSchema,
    items: z.array(
      z.object({
        category: z.object({ id: z.uuid(), name: z.string(), isActive: z.boolean() }).nullable(),
        /** Payments with their transaction date in the period, any status. */
        paymentCount: z.number().int(),
        ...breakdownFields,
      }),
    ),
  })
  .meta({ id: 'RevenueByCategory' });

const modeRowSchema = z.object({
  paymentCount: z.number().int(),
  ...breakdownFields,
});

export const byPaymentModeSchema = contextSchema
  .extend({
    modes: z.object({ ONLINE: modeRowSchema, OFFLINE: unavailableSchema }),
    payerTypes: z.object({ INDIVIDUAL: modeRowSchema, SCHOOL_SPONSORED: unavailableSchema }),
    methods: z.array(modeRowSchema.extend({ method: z.string() })),
  })
  .meta({ id: 'RevenueByPaymentMode' });

export const paymentStatusSchema = contextSchema
  .extend({
    statuses: z.array(
      z.object({
        status: z.enum(PAYMENT_STATUSES),
        group: z.enum(STATUS_GROUPS),
        count: z.number().int(),
        amount: money,
        refundedAmount: money,
      }),
    ),
    groups: z.array(
      z.object({ group: z.enum(STATUS_GROUPS), count: z.number().int(), amount: money }),
    ),
    reversals: unavailableSchema,
  })
  .meta({ id: 'RevenuePaymentStatus' });

export const discountsSchema = contextSchema
  .extend({ discounts: unavailableSchema, coupons: unavailableSchema })
  .meta({ id: 'RevenueDiscounts' });

export const transactionSchema = z.object({
  paymentId: z.uuid(),
  /** The gateway's id of the charge (never card or bank details: none are stored). */
  gatewayTransactionId: z.string().nullable(),
  gatewayOrderId: z.string().nullable(),
  student: z.object({ id: z.uuid(), name: z.string() }),
  school: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  category: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  purpose: z.enum(PAYMENT_PURPOSES),
  payerType: z.literal('INDIVIDUAL'),
  paymentMode: z.literal('ONLINE'),
  method: z.string(),
  currency: z.string(),
  amount: money,
  /** Not recorded: always null. */
  discount: z.null(),
  tax: z.null(),
  /** `amount` when collected, otherwise 0.00. */
  paidAmount: money,
  refundedAmount: money,
  netAmount: money,
  status: z.enum(PAYMENT_STATUSES),
  statusGroup: z.enum(STATUS_GROUPS),
  /** Paid time when collected, otherwise when the payment was created. */
  transactionDate: z.string(),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
  lastRefundAt: z.string().nullable(),
  /** Not recorded: always null. */
  settlementDate: z.null(),
});

export const transactionPageSchema = contextSchema
  .extend({
    items: z.array(transactionSchema),
    page: pageMetaSchema,
    totals: z.object({
      count: z.number().int(),
      amount: money,
      paidAmount: money,
      refundedAmount: money,
      netAmount: money,
    }),
  })
  .meta({ id: 'RevenueTransactionPage' });

export const reconciliationSchema = contextSchema
  .extend({
    status: z.literal('NOT_AVAILABLE'),
    reconciliation: unavailableSchema,
    internal: z.object({
      successfulCount: z.number().int(),
      collectedAmount: money,
      refundCount: z.number().int(),
      refundAmount: money,
    }),
    gateway: z.null(),
  })
  .meta({ id: 'RevenueReconciliation' });
