import { z } from 'zod';

/**
 * Payment reconciliation API (oes-frontend/docs/api-contracts/payment-reconciliation.md).
 * Amounts are main units as JSON numbers; periods are calendar days in the organization's time
 * zone; instants are ISO-8601 UTC.
 */

export const runParamsSchema = z.object({ runId: z.uuid() });

export const emptyBodySchema = z.strictObject({});

const RUN_STATUSES = ['IN_PROGRESS', 'SUCCESS', 'PARTIAL', 'FAILED'] as const;

export const runSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(RUN_STATUSES),
    trigger: z.enum(['SCHEDULED', 'MANUAL']),
    executedAt: z.string().nullable(),
    createdAt: z.string(),
    periodStart: z.iso.date(),
    periodEnd: z.iso.date(),
    totals: z.object({
      processed: z.number().int(),
      matched: z.number().int(),
      mismatched: z.number().int(),
      missing: z.number().int(),
      unresolved: z.number().int(),
    }),
    amountDiscrepancy: z.object({ amount: z.number(), currency: z.string() }),
    errors: z.array(z.string()),
    warnings: z.array(z.string()),
  })
  .meta({ id: 'ReconciliationRun' });
export type RunDto = z.infer<typeof runSchema>;

export const mismatchSchema = z
  .object({
    id: z.uuid(),
    type: z.enum([
      'MISSING_TRANSACTION',
      'AMOUNT_MISMATCH',
      'DUPLICATE',
      'STATUS_MISMATCH',
      'SETTLEMENT_MISMATCH',
    ]),
    missingFrom: z.enum(['INTERNAL', 'GATEWAY']).nullable(),
    internalReference: z.string().nullable(),
    gatewayReference: z.string().nullable(),
    internalAmount: z.number().nullable(),
    gatewayAmount: z.number().nullable(),
    currency: z.string().nullable(),
    internalStatus: z.string().nullable(),
    gatewayStatus: z.string().nullable(),
    detectedAt: z.string(),
    investigationStatus: z.enum(['OPEN', 'UNDER_REVIEW', 'RESOLVED']),
    reason: z.string().nullable(),
    resolutionNotes: z.string().nullable(),
  })
  .meta({ id: 'ReconciliationMismatch' });
export type MismatchDto = z.infer<typeof mismatchSchema>;

export const runRequestResultSchema = z.object({
  runId: z.uuid(),
  status: z.enum(RUN_STATUSES),
});
export type RunRequestResultDto = z.infer<typeof runRequestResultSchema>;
