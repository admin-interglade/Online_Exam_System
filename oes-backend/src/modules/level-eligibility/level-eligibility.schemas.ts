import { z } from 'zod';

import { pageMetaSchema, paginationQuerySchema } from '../../common/http/pagination.js';

import { ELIGIBILITY_STATUSES } from './level-eligibility.tables.js';

export const examParamsSchema = z.object({ examId: z.uuid() });
export const eligibilityParamsSchema = z.object({ examId: z.uuid(), eligibilityId: z.uuid() });

export const listQuerySchema = paginationQuerySchema.extend({
  status: z.enum(ELIGIBILITY_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
});

export const grantBodySchema = z
  .strictObject({
    studentId: z.uuid(),
    reason: z.string().trim().min(5).max(500),
    expiresAt: z.iso.datetime({ offset: true }).optional(),
  })
  .meta({ id: 'GrantLevelEligibilityRequest' });

export const revokeBodySchema = z
  .strictObject({ reason: z.string().trim().min(5).max(500) })
  .meta({ id: 'RevokeLevelEligibilityRequest' });

export const eligibilityItemSchema = z
  .object({
    id: z.uuid(),
    studentId: z.uuid(),
    name: z.string(),
    email: z.string(),
    school: z.string().nullable(),
    status: z.enum(ELIGIBILITY_STATUSES),
    origin: z.enum(['QUALIFICATION', 'ADMIN']),
    sourceExam: z.object({ examId: z.uuid(), name: z.string() }).nullable(),
    sourceAttemptId: z.uuid().nullable(),
    qualifiedAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
    reason: z.string().nullable(),
    usedAttempts: z.number().int(),
  })
  .meta({ id: 'LevelEligibility' });

export const eligibilityListSchema = z
  .object({ items: z.array(eligibilityItemSchema), pagination: pageMetaSchema })
  .meta({ id: 'LevelEligibilityList' });

export const revokeResultSchema = z.object({
  id: z.uuid(),
  status: z.enum(ELIGIBILITY_STATUSES),
});

export const syncResultSchema = z.object({
  created: z.number().int(),
  alreadyEligible: z.number().int(),
});
