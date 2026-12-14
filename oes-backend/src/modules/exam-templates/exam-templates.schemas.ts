import { z } from 'zod';

import { paginationQuerySchema, sortQuerySchema } from '../../common/http/pagination.js';
import { text } from '../../common/validation/schemas.js';
import {
  proctoringPolicySchema,
  resumePolicySchema,
  scoringConfigSchema,
  violationRulesSchema,
} from '../system-settings/index.js';

import {
  DIFFICULTIES,
  NAVIGATION_MODES,
  PROGRESSION_TYPES,
  TEMPLATE_LIMITS,
  TEMPLATE_TYPES,
  VERSION_STATUSES,
} from './exam-templates.rules.js';

/** API contract of exam template management (docs/exam-templates-api.md). */

const typeSchema = z.enum(TEMPLATE_TYPES);
const statusSchema = z.enum(VERSION_STATUSES);
const navigationSchema = z.enum(NAVIGATION_MODES);
const versionNumberSchema = z.number().int().min(1);
const minutes = z.number().int().min(1).max(TEMPLATE_LIMITS.maxDurationMinutes);
const marks = z.number().positive().max(TEMPLATE_LIMITS.maxMarksPerQuestion).multipleOf(0.01);
const count = z.number().int().min(0).max(TEMPLATE_LIMITS.maxQuestionsPerSection);

export const templateParamsSchema = z.object({ id: z.uuid() });

export const TEMPLATE_SORT_FIELDS = ['name', 'createdAt', 'updatedAt'] as const;
export type TemplateSortField = (typeof TEMPLATE_SORT_FIELDS)[number];

export const listTemplatesQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  categoryId: z.uuid().optional(),
  examLevelId: z.uuid().optional(),
  templateType: typeSchema.optional(),
  /** Status of the template's latest version. */
  status: statusSchema.optional(),
  sort: sortQuerySchema(TEMPLATE_SORT_FIELDS, '-updatedAt'),
});
export type ListTemplatesQuery = z.infer<typeof listTemplatesQuerySchema>;

/** `?version=2` reads one version; without it the latest version is returned. */
export const templateVersionQuerySchema = z.object({
  version: z.coerce.number().int().min(1).optional(),
});

const sectionBodySchema = z.strictObject({
  name: text(TEMPLATE_LIMITS.sectionName),
  questionCount: z.number().int().min(1).max(TEMPLATE_LIMITS.maxQuestionsPerSection),
  /** Topic names the section draws from. Empty: any topic. */
  topics: z.array(text(TEMPLATE_LIMITS.topicName)).max(TEMPLATE_LIMITS.maxTopicsPerSection),
  /** `null`: any difficulty. Otherwise the three counts must add up to `questionCount`. */
  difficultyMix: z.strictObject({ easy: count, medium: count, hard: count }).nullable(),
  marksPerQuestion: marks,
  durationMinutes: minutes.nullable(),
  /** Section cut-off in marks. */
  minimumScore: z.number().min(0).max(1_000_000).multipleOf(0.01).nullable(),
});

const configurationShape = {
  name: text(TEMPLATE_LIMITS.name),
  categoryId: z.uuid(),
  examLevelId: z.uuid(),
  templateType: typeSchema,
  durationMinutes: minutes,
  navigationMode: navigationSchema,
  negativeMarking: z.strictObject({
    enabled: z.boolean(),
    /** Marks deducted for each wrong answer; null when negative marking is off. */
    marksPerWrongAnswer: marks.nullable(),
  }),
  passing: z.strictObject({
    overallPercentage: z.number().min(0).max(100).multipleOf(0.01).nullable(),
  }),
  progression: z.strictObject({
    type: z.enum(PROGRESSION_TYPES),
    /** RANK: lowest qualifying rank. PERCENTILE: minimum percentile. NONE: null. */
    value: z.number().positive().max(TEMPLATE_LIMITS.maxRank).multipleOf(0.01).nullable(),
  }),
  /**
   * What happens when a student comes back to a running exam (resume limit, new tab, browser
   * restart). Omitted on create: the organization default applies. Omitted on update: unchanged;
   * null clears it. Attempts capture the policy when they start.
   */
  resumePolicy: resumePolicySchema.nullable().optional(),
  /**
   * What the server does with a student's proctoring violations (flag, force a submission).
   * Omitted on create: the organization default applies. Omitted on update: unchanged; null
   * clears it. Attempts capture the policy when they start.
   */
  proctoringPolicy: proctoringPolicySchema.nullable().optional(),
  /**
   * Configurable violation rules (docs/proctoring-rules-api.md): event weights, thresholds and
   * actions. Portal Admins only. When set they replace the simple `proctoringPolicy` (the two are
   * never sent together). Omitted on update: unchanged; null clears them.
   */
  violationRules: violationRulesSchema.nullable().optional(),
  /**
   * How attempts are scored (precision, negative scores, tie-breakers, next level, section
   * overrides). Omitted on create: defaults. Omitted on update: unchanged; null clears it.
   */
  scoringConfig: scoringConfigSchema.nullable().optional(),
  /** In display order: the first section is section 1. */
  sections: z.array(sectionBodySchema).min(1).max(TEMPLATE_LIMITS.maxSections),
};

/** `strictObject` rejects unknown fields. A new template always starts as a DRAFT version 1. */
const oneProctoringSource = (
  body: { proctoringPolicy?: unknown; violationRules?: unknown },
  context: z.RefinementCtx,
) => {
  if (
    body.proctoringPolicy !== undefined &&
    body.proctoringPolicy !== null &&
    body.violationRules !== undefined &&
    body.violationRules !== null
  ) {
    context.addIssue({
      code: 'custom',
      path: ['violationRules'],
      message: 'Use either the simple proctoring policy or violation rules, not both.',
    });
  }
};

export const createTemplateBodySchema = z
  .strictObject(configurationShape)
  .superRefine(oneProctoringSource)
  .meta({ id: 'CreateExamTemplate' });
export type TemplateConfigurationBody = z.infer<typeof createTemplateBodySchema>;

const expectedUpdatedAt = z.iso.datetime({ offset: true });

/** Replaces the whole configuration of the DRAFT version. A stale `expectedUpdatedAt` is a 409. */
export const updateTemplateBodySchema = z
  .strictObject({ ...configurationShape, expectedUpdatedAt })
  .superRefine(oneProctoringSource)
  .meta({ id: 'UpdateExamTemplate' });
export type UpdateTemplateBody = z.infer<typeof updateTemplateBodySchema>;

/** Validate, publish and new-version act on what the administrator last saw. */
export const templateActionBodySchema = z
  .strictObject({ expectedUpdatedAt })
  .meta({ id: 'ExamTemplateAction' });
export type TemplateActionBody = z.infer<typeof templateActionBodySchema>;

const issueSchema = z.object({ field: z.string().nullable(), message: z.string() });

export const templateValidationSchema = z
  .object({
    status: z.enum(['PASSED', 'FAILED']),
    /** True only when no error and no shortfall was found. */
    publishable: z.boolean(),
    validatedAt: z.iso.datetime(),
    sections: z.array(
      z.object({
        position: z.number().int(),
        name: z.string(),
        requiredCount: z.number().int(),
        availableCount: z.number().int(),
        missingCount: z.number().int(),
        shortfalls: z.array(
          z.object({
            difficulty: z.enum(DIFFICULTIES).nullable(),
            topics: z.array(z.string()),
            required: z.number().int(),
            available: z.number().int(),
            missing: z.number().int(),
          }),
        ),
      }),
    ),
    errors: z.array(issueSchema),
  })
  .meta({ id: 'ExamTemplateValidation' });
export type TemplateValidationDto = z.infer<typeof templateValidationSchema>;

const allowedActionsSchema = z.object({
  edit: z.boolean(),
  validate: z.boolean(),
  publish: z.boolean(),
  createVersion: z.boolean(),
});

const namedRef = z.object({ id: z.uuid(), name: z.string(), active: z.boolean() });

export const templateSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    category: namedRef,
    level: namedRef.extend({ sequence: z.number().int() }),
    templateType: typeSchema,
    /** Number and status of the latest version. */
    version: versionNumberSchema,
    status: statusSchema,
    /** Number of the newest published version, when it is not the latest one. */
    publishedVersion: versionNumberSchema.nullable(),
    sectionCount: z.number().int(),
    totalQuestions: z.number().int(),
    durationMinutes: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    allowedActions: allowedActionsSchema,
  })
  .meta({ id: 'ExamTemplateSummary' });
export type TemplateSummaryDto = z.infer<typeof templateSummarySchema>;

export const templateSchema = z
  .object({
    id: z.uuid(),
    /** Identifies this version; an exam follows a version through it. */
    versionId: z.uuid(),
    /** The version this response describes. */
    version: versionNumberSchema,
    status: statusSchema,
    latestVersion: versionNumberSchema,
    publishedVersion: versionNumberSchema.nullable(),
    name: z.string(),
    categoryId: z.uuid(),
    category: namedRef,
    examLevelId: z.uuid(),
    level: namedRef.extend({ sequence: z.number().int() }),
    templateType: typeSchema,
    durationMinutes: z.number().int(),
    navigationMode: navigationSchema,
    negativeMarking: z.object({
      enabled: z.boolean(),
      marksPerWrongAnswer: z.number().nullable(),
    }),
    passing: z.object({ overallPercentage: z.number().nullable() }),
    progression: z.object({ type: z.enum(PROGRESSION_TYPES), value: z.number().nullable() }),
    /** Null: the organization setting `exams.resume-policy` (or the built-in default) applies. */
    resumePolicy: resumePolicySchema.nullable(),
    /** Null: the organization setting `exams.proctoring-policy` (or the built-in default) applies. */
    proctoringPolicy: proctoringPolicySchema.nullable(),
    /** Null: no custom rules; the proctoring policy above (or its default) is evaluated. */
    violationRules: violationRulesSchema.nullable(),
    /** Null: the default scoring configuration applies. */
    scoringConfig: scoringConfigSchema.nullable(),
    sections: z.array(
      z.object({
        id: z.uuid(),
        position: z.number().int(),
        name: z.string(),
        questionCount: z.number().int(),
        topics: z.array(z.string()),
        difficultyMix: z
          .object({ easy: z.number().int(), medium: z.number().int(), hard: z.number().int() })
          .nullable(),
        marksPerQuestion: z.number(),
        durationMinutes: z.number().int().nullable(),
        minimumScore: z.number().nullable(),
      }),
    ),
    totalQuestions: z.number().int(),
    totalMarks: z.number(),
    /** The last question bank check of this version; null when it was never run or is outdated. */
    validation: templateValidationSchema.nullable(),
    publishedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    versions: z.array(
      z.object({
        versionId: z.uuid(),
        version: versionNumberSchema,
        status: statusSchema,
        publishedAt: z.iso.datetime().nullable(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
        /** Exams that follow this version. */
        examCount: z.number().int().min(0),
      }),
    ),
    allowedActions: allowedActionsSchema,
  })
  .meta({ id: 'ExamTemplate' });
export type TemplateDto = z.infer<typeof templateSchema>;

/** The published versions an exam of one category and level may follow. */
export const usableVersionsQuerySchema = z.object({
  categoryId: z.uuid(),
  examLevelId: z.uuid(),
});
export type UsableVersionsQuery = z.infer<typeof usableVersionsQuerySchema>;

export const usableVersionSchema = z
  .object({
    versionId: z.uuid(),
    templateId: z.uuid(),
    version: versionNumberSchema,
    name: z.string(),
    durationMinutes: z.number().int(),
    sectionCount: z.number().int(),
    totalQuestions: z.number().int(),
    publishedAt: z.iso.datetime().nullable(),
    /** Exams that already follow this version. */
    examCount: z.number().int().min(0),
  })
  .meta({ id: 'ExamTemplateUsableVersion' });
export type UsableVersionDto = z.infer<typeof usableVersionSchema>;

export const templateOptionsSchema = z
  .object({
    categories: z.array(z.object({ id: z.uuid(), name: z.string() })),
    levels: z.array(
      z.object({ id: z.uuid(), name: z.string(), code: z.string(), sequence: z.number().int() }),
    ),
    templateTypes: z.array(typeSchema),
    navigationModes: z.array(navigationSchema),
    statuses: z.array(statusSchema),
    progressionTypes: z.array(z.enum(PROGRESSION_TYPES)),
    difficulties: z.array(z.enum(DIFFICULTIES)),
    /** Topics that approved, active questions of the organization carry. */
    topics: z.array(z.string()),
    /** Starting sections per level; a level without an entry starts with one empty section. */
    defaults: z.array(
      z.object({
        examLevelId: z.uuid(),
        sectionCount: z.number().int(),
        questionsPerSection: z.number().int(),
      }),
    ),
    limits: z.object({
      name: z.number().int(),
      sectionName: z.number().int(),
      maxSections: z.number().int(),
      maxQuestionsPerSection: z.number().int(),
      maxTopicsPerSection: z.number().int(),
      topicName: z.number().int(),
      maxDurationMinutes: z.number().int(),
      maxMarksPerQuestion: z.number(),
    }),
  })
  .meta({ id: 'ExamTemplateOptions' });
export type TemplateOptionsDto = z.infer<typeof templateOptionsSchema>;
