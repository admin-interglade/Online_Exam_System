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
} from '../organization-revenue/index.js';

import { EXPORT_FORMATS, EXPORT_STATUSES, REPORT_TYPES } from './financial-reports.rules.js';

/**
 * API contract of financial reports (ADR 0018). Filters mean exactly what they mean on the
 * revenue dashboard (ADR 0016), so a report and the dashboard agree for the same filters. No
 * organization id anywhere: the organization is the session's.
 */

const money = z
  .string()
  .regex(/^-?\d+\.\d{2}$/)
  .describe('Decimal amount, 2 places');

const filterFields = {
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** ISO 4217. Amounts of different currencies are never added together. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'must be an ISO 4217 code, e.g. INR')
    .optional(),
  purpose: z.enum(PURPOSE_FILTERS).default('REGISTRATION_FEE'),
  schoolId: z.uuid().optional(),
  /** A category id, or `UNASSIGNED` for students without a category. */
  categoryId: z.union([z.uuid(), z.literal('UNASSIGNED')]).optional(),
  /** Gateway payment method as recorded (e.g. `upi`, `card`), or `unknown`. */
  method: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]{1,30}$/, 'letters, digits, - or _')
    .optional(),
};

const transactionFilterFields = { ...filterFields, status: z.enum(PAYMENT_STATUSES).optional() };

export const TRANSACTION_SORT_FIELDS = [
  'transactionDate',
  'amount',
  'schoolName',
  'status',
  'studentName',
] as const;
export const SUMMARY_SORT_FIELDS = [
  'schoolName',
  'gross',
  'net',
  'refunds',
  'collectedCount',
  'pendingAmount',
] as const;
export const DEFAULT_TRANSACTION_SORT = '-transactionDate';
export const DEFAULT_SUMMARY_SORT = 'schoolName';

export const transactionsQuerySchema = paginationQuerySchema
  .extend({
    ...transactionFilterFields,
    sort: sortQuerySchema(TRANSACTION_SORT_FIELDS, DEFAULT_TRANSACTION_SORT),
  })
  .strict();
export type TransactionsQuery = z.infer<typeof transactionsQuerySchema>;

export const schoolSummaryQuerySchema = z.strictObject({
  ...filterFields,
  sort: sortQuerySchema(SUMMARY_SORT_FIELDS, DEFAULT_SUMMARY_SORT),
});
export type SchoolSummaryQuery = z.infer<typeof schoolSummaryQuerySchema>;

export type ReportFilters = z.infer<z.ZodObject<typeof filterFields>> & {
  status?: (typeof PAYMENT_STATUSES)[number] | undefined;
};

const confirmed = z.literal(true, {
  error: 'Confirm the report type, format and filters to start the export.',
});

/**
 * One export request. `sort` uses the preview's syntax (`-transactionDate,schoolName`), so the
 * file lists rows in the order shown on screen. `requestId` (one per click on "Export") makes a
 * repeated submission return the same job.
 */
export const createExportBodySchema = z.discriminatedUnion('reportType', [
  z.strictObject({
    reportType: z.literal('TRANSACTIONS'),
    format: z.enum(EXPORT_FORMATS),
    filters: z.strictObject(transactionFilterFields).default({ purpose: 'REGISTRATION_FEE' }),
    sort: sortQuerySchema(TRANSACTION_SORT_FIELDS, DEFAULT_TRANSACTION_SORT),
    confirmed,
    requestId: z.uuid().optional(),
  }),
  z.strictObject({
    reportType: z.literal('SCHOOL_PAYMENT_SUMMARY'),
    format: z.enum(EXPORT_FORMATS),
    filters: z.strictObject(filterFields).default({ purpose: 'REGISTRATION_FEE' }),
    sort: sortQuerySchema(SUMMARY_SORT_FIELDS, DEFAULT_SUMMARY_SORT),
    confirmed,
    requestId: z.uuid().optional(),
  }),
]);
export type CreateExportBody = z.infer<typeof createExportBodySchema>;

export const exportParamsSchema = z.strictObject({ id: z.uuid() });
export const noQuerySchema = z.strictObject({});
export const noBodySchema = z.strictObject({}).optional();

// --- responses ----------------------------------------------------------------------------------

const periodSchema = z.object({ from: z.string(), to: z.string() });

const notAvailableSchema = z.object({
  available: z.literal(false),
  reason: z.string(),
  message: z.string(),
});

const columnSchema = z.union([
  z.object({
    key: z.string(),
    header: z.string(),
    kind: z.enum(['text', 'money', 'count', 'datetime']),
    available: z.literal(true),
  }),
  z.object({
    key: z.string(),
    header: z.string(),
    kind: z.enum(['text', 'money', 'count', 'datetime']),
    available: z.literal(false),
    reason: z.string(),
    message: z.string(),
  }),
]);

const contextSchema = z.object({
  currency: z.string(),
  period: periodSchema,
  purpose: z.enum(PURPOSE_FILTERS),
  timeZone: z.string(),
  columns: z.array(columnSchema),
});

export const transactionRowSchema = z.object({
  /** The internal payment id: unique per transaction and stable. */
  paymentId: z.uuid(),
  gatewayTransactionId: z.string().nullable(),
  student: z.object({ id: z.uuid(), name: z.string() }),
  school: z.object({ id: z.uuid(), code: z.string(), name: z.string() }).nullable(),
  category: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  purpose: z.enum(PAYMENT_PURPOSES),
  paymentMode: z.literal('ONLINE'),
  method: z.string(),
  currency: z.string(),
  amount: money,
  tax: z.null(),
  paidAmount: money,
  refundedAmount: money,
  netAmount: money,
  status: z.enum(PAYMENT_STATUSES),
  transactionDate: z.string(),
  paidAt: z.string().nullable(),
  lastRefundAt: z.string().nullable(),
  invoiceReference: z.null(),
  settlementReference: z.null(),
});
export type TransactionRowDto = z.infer<typeof transactionRowSchema>;

export const transactionTotalsSchema = z.object({
  count: z.number().int(),
  amount: money,
  paidAmount: money,
  refundedAmount: money,
  netAmount: money,
});

export const transactionPreviewSchema = contextSchema
  .extend({
    items: z.array(transactionRowSchema),
    page: pageMetaSchema,
    /** Totals of every row matching the filters (all pages), as in the exported file. */
    totals: transactionTotalsSchema,
  })
  .meta({ id: 'FinancialTransactionPreview' });

const summaryFigures = {
  paymentCount: z.number().int(),
  totalAmount: money,
  collectedCount: z.number().int(),
  gross: money,
  refunds: money,
  net: money,
  pendingCount: z.number().int(),
  pendingAmount: money,
  failedCount: z.number().int(),
  failedAmount: money,
};

export const schoolSummaryRowSchema = z.object({
  /** `null`: payments of students who are not linked to a school. */
  school: z
    .object({ id: z.uuid(), code: z.string(), name: z.string(), isActive: z.boolean() })
    .nullable(),
  ...summaryFigures,
});
export type SchoolSummaryRowDto = z.infer<typeof schoolSummaryRowSchema>;

export const schoolSummaryPreviewSchema = contextSchema
  .extend({
    /** Always shown: these are payments, not invoices. */
    invoices: notAvailableSchema,
    items: z.array(schoolSummaryRowSchema),
    totals: z.object(summaryFigures),
  })
  .meta({ id: 'FinancialSchoolPaymentSummary' });

export const exportSchema = z
  .object({
    id: z.uuid(),
    /** The job id shown to people, e.g. FR-1001. */
    reference: z.string(),
    reportType: z.enum(REPORT_TYPES),
    format: z.enum(EXPORT_FORMATS),
    status: z.enum(EXPORT_STATUSES),
    /** 0–100 while processing. */
    progress: z.number().int(),
    filters: z.record(z.string(), z.unknown()),
    period: periodSchema,
    requestedBy: z.object({ id: z.uuid().nullable(), name: z.string().nullable() }),
    requestedAt: z.string(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
    rowCount: z.number().int().nullable(),
    fileName: z.string().nullable(),
    sizeBytes: z.number().int().nullable(),
    retryCount: z.number().int(),
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
    downloadAvailable: z.boolean(),
    canRetry: z.boolean(),
  })
  .meta({ id: 'FinancialReportExport' });
export type ExportDto = z.infer<typeof exportSchema>;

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
    schools: z.array(
      z.object({ id: z.uuid(), code: z.string(), name: z.string(), isActive: z.boolean() }),
    ),
    categories: z.array(z.object({ id: z.uuid(), name: z.string(), isActive: z.boolean() })),
    reportTypes: z.array(
      z.object({
        type: z.enum(REPORT_TYPES),
        title: z.string(),
        description: z.string(),
        columns: z.array(columnSchema),
        sortFields: z.array(z.string()),
        defaultSort: z.string(),
      }),
    ),
    formats: z.array(
      z.object({
        format: z.enum(EXPORT_FORMATS),
        maxRows: z.number().int(),
        extension: z.string(),
      }),
    ),
    retentionDays: z.number().int(),
    filters: z.object({
      examCycle: notAvailableSchema,
      paymentModeOffline: notAvailableSchema,
    }),
    scheduling: notAvailableSchema,
  })
  .meta({ id: 'FinancialReportOptions' });
