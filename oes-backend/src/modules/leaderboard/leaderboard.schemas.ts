import { z } from 'zod';

import { pageMetaSchema, PAGINATION } from '../../common/http/pagination.js';

import {
  DISPLAY_NAME_MODES,
  MAX_RULES,
  rankingRuleSchema,
  RULE_DIRECTIONS,
  RULE_FIELDS,
  SCOPES,
} from './leaderboard.rules.js';
import { SNAPSHOT_STATUSES } from './leaderboard.tables.js';

/** Request and response DTOs of docs/leaderboard-api.md. */

const examCycle = z.string().regex(/^\d{4}-\d{2}$/, 'Use an exam cycle such as 2026-27.');
const level = z.string().regex(/^[A-Z0-9_]{1,40}$/, 'Use a level code such as LEVEL_1.');
const pageSize = z.coerce.number().int().min(1).max(PAGINATION.maxPageSize).optional();

// --- admin -------------------------------------------------------------------------------------

export const examParamsSchema = z.object({ examId: z.uuid() });

const ruleDtoSchema = z.object({
  field: z.enum(RULE_FIELDS),
  direction: z.enum(RULE_DIRECTIONS),
  priority: z.number().int(),
  sectionPosition: z.number().int().nullable(),
});

export const rulesSchema = z.object({
  examId: z.uuid(),
  level: z.string(),
  levelName: z.string(),
  /** 0 while the defaults apply (nothing saved yet for this level). */
  ruleVersion: z.number().int(),
  isDefault: z.boolean(),
  rules: ruleDtoSchema.array(),
  /** The final tie-breaker, always applied after the rules. */
  finalTieBreaker: z.literal('STUDENT_ID'),
  updatedAt: z.string().nullable(),
});
export type RulesDto = z.infer<typeof rulesSchema>;

export const saveRulesBodySchema = z
  .object({
    rules: rankingRuleSchema.array().min(1).max(MAX_RULES),
    /** The version being edited (0 for the defaults); a stale one is 409. */
    ruleVersion: z.number().int().min(0),
  })
  .strict();
export type SaveRulesBody = z.infer<typeof saveRulesBodySchema>;

export const calculateResultSchema = z.object({
  examId: z.uuid(),
  examCycle: z.string(),
  level: z.string(),
  rankingVersion: z.number().int(),
  processedStudents: z.number().int(),
  status: z.enum(SNAPSHOT_STATUSES),
});

export const publishBodySchema = z
  .object({
    /** The version the admin reviewed: only that one is published. */
    rankingVersion: z.number().int().min(1),
    confirm: z.literal(true),
  })
  .strict();
export type PublishBody = z.infer<typeof publishBodySchema>;

const snapshotSchema = z.object({
  rankingVersion: z.number().int(),
  status: z.enum(SNAPSHOT_STATUSES),
  processedStudents: z.number().int(),
  ruleVersion: z.number().int(),
  startedAt: z.string(),
  completedAt: z.string().nullable(),
  publishedAt: z.string().nullable(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
});
export type SnapshotDto = z.infer<typeof snapshotSchema>;

export const statusSchema = z.object({
  examId: z.uuid(),
  examCycle: z.string().nullable(),
  level: z.string(),
  levelName: z.string(),
  /** The exams whose results share this leaderboard (same level and cycle). */
  exams: z.object({ examId: z.uuid(), title: z.string() }).array(),
  eligibleResults: z.number().int(),
  latest: snapshotSchema.nullable(),
  published: snapshotSchema.nullable(),
  canCalculate: z.boolean(),
  canPublish: z.boolean(),
  /** Published results changed after the latest calculation: recalculate before publishing. */
  resultsChangedSinceCalculation: z.boolean(),
  blockers: z.string().array(),
});
export type StatusDto = z.infer<typeof statusSchema>;

// --- student -----------------------------------------------------------------------------------

export const leaderboardQuerySchema = z.object({
  examCycleId: examCycle.optional(),
  level: level.optional(),
  categoryId: z.uuid().optional(),
  schoolId: z.uuid().optional(),
  regionId: z.string().trim().min(1).max(100).optional(),
  scope: z.enum(SCOPES).default('OVERALL'),
  page: z.coerce.number().int().min(1).max(100_000).default(PAGINATION.defaultPage),
  pageSize,
  /** Alias of pageSize (same maximum). */
  limit: pageSize,
});
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;

export const optionsQuerySchema = z.object({
  examCycleId: examCycle.optional(),
  level: level.optional(),
});
export type OptionsQuery = z.infer<typeof optionsQuerySchema>;

const appliedFiltersSchema = z.object({
  examCycleId: z.string(),
  level: z.string(),
  levelName: z.string(),
  scope: z.enum(SCOPES),
  categoryId: z.string().nullable(),
  schoolId: z.string().nullable(),
  regionId: z.string().nullable(),
});

export const leaderboardSchema = z.object({
  filters: appliedFiltersSchema,
  ranking: z
    .object({
      rank: z.number().int(),
      studentName: z.string(),
      schoolName: z.string().nullable(),
      score: z.number(),
      percentage: z.number(),
      isCurrentStudent: z.boolean(),
    })
    .array(),
  pagination: pageMetaSchema,
  /** The caller's own position in this ranking; null when they are not part of it. */
  studentPosition: z
    .object({
      rank: z.number().int(),
      score: z.number(),
      percentage: z.number(),
      percentile: z.number(),
      totalRanked: z.number().int(),
      isInsideCurrentPage: z.boolean(),
    })
    .nullable(),
  rankingVersion: z.number().int(),
  publishedAt: z.string().nullable(),
  privacy: z.object({ displayNameMode: z.enum(DISPLAY_NAME_MODES), showSchool: z.boolean() }),
});
export type LeaderboardDto = z.infer<typeof leaderboardSchema>;

const optionSchema = z.object({ id: z.string(), name: z.string() });

export const optionsSchema = z.object({
  leaderboards: z
    .object({
      examCycleId: z.string(),
      level: z.string(),
      levelName: z.string(),
      publishedAt: z.string().nullable(),
    })
    .array(),
  selected: z.object({ examCycleId: z.string(), level: z.string() }).nullable(),
  categories: optionSchema.array(),
  schools: optionSchema.array(),
  regions: optionSchema.array(),
  scopes: z.enum(SCOPES).array(),
});
export type OptionsDto = z.infer<typeof optionsSchema>;
