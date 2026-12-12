import { z } from 'zod';

import { pageMetaSchema, PAGINATION, sortQuerySchema } from '../../common/http/pagination.js';

import {
  DIFFICULTIES,
  MATERIAL_ACTIONS,
  MATERIAL_LIMITS,
  MATERIAL_STATUSES,
  MATERIAL_TYPES,
  VISIBILITY_TYPES,
} from './study-materials.rules.js';

/** API contract of the study material library (docs/study-materials-api.md). */

const typeSchema = z.enum(MATERIAL_TYPES);
const statusSchema = z.enum(MATERIAL_STATUSES);
const difficultySchema = z.enum(DIFFICULTIES);
const visibilityTypeSchema = z.enum(VISIBILITY_TYPES);
const instant = z.iso.datetime();
const named = z.object({ id: z.uuid(), name: z.string() });
const option = z.object({ code: z.string(), label: z.string() });

/** `limit` is accepted as an alias of `pageSize` (the ticket's name for it). */
const pageShape = {
  page: z.coerce.number().int().min(1).default(PAGINATION.defaultPage),
  pageSize: z.coerce.number().int().min(1).max(PAGINATION.maxPageSize).optional(),
  limit: z.coerce.number().int().min(1).max(PAGINATION.maxPageSize).optional(),
};
const withPageSize = <T extends { pageSize?: number | undefined; limit?: number | undefined }>(
  query: T,
) => ({
  ...query,
  pageSize: query.pageSize ?? query.limit ?? PAGINATION.defaultPageSize,
});

// --- requests ----------------------------------------------------------------------------------

export const materialParamsSchema = z.object({ id: z.uuid() });
export const noQuerySchema = z.strictObject({});
export const noBodySchema = z.strictObject({});

export const ADMIN_SORT_FIELDS = ['updatedAt', 'createdAt', 'title', 'publishedAt'] as const;

export const listMaterialsQuerySchema = z
  .object({
    ...pageShape,
    levelId: z.uuid().optional(),
    categoryId: z.uuid().optional(),
    sectionId: z.uuid().optional(),
    topicId: z.uuid().optional(),
    difficulty: difficultySchema.optional(),
    type: typeSchema.optional(),
    status: statusSchema.optional(),
    visibility: visibilityTypeSchema.optional(),
    search: z.string().trim().max(100).optional(),
    sort: sortQuerySchema(ADMIN_SORT_FIELDS, '-updatedAt'),
  })
  .transform(withPageSize);
export type ListMaterialsQuery = z.output<typeof listMaterialsQuerySchema>;

export const STUDENT_SORT_FIELDS = ['publishedAt', 'title'] as const;

export const studentListQuerySchema = z
  .object({
    ...pageShape,
    levelId: z.uuid().optional(),
    categoryId: z.uuid().optional(),
    sectionId: z.uuid().optional(),
    topicId: z.uuid().optional(),
    difficulty: difficultySchema.optional(),
    type: typeSchema.optional(),
    search: z.string().trim().max(100).optional(),
    sort: sortQuerySchema(STUDENT_SORT_FIELDS, '-publishedAt'),
  })
  .transform(withPageSize);
export type StudentListQuery = z.output<typeof studentListQuerySchema>;

const visibilityBodySchema = z.strictObject({
  type: visibilityTypeSchema,
  categoryIds: z.array(z.uuid()).max(100).default([]),
});
export type VisibilityBody = z.output<typeof visibilityBodySchema>;
export const setVisibilityBodySchema = visibilityBodySchema;

const optionalId = z.uuid().nullable().optional();

const metadataShape = {
  description: z.string().max(MATERIAL_LIMITS.description).nullable().optional(),
  levelId: optionalId,
  categoryId: optionalId,
  sectionId: optionalId,
  topicId: optionalId,
  difficulty: difficultySchema.nullable().optional(),
  downloadAllowed: z.boolean().optional(),
  /** ARTICLE only. Sanitized on every write. */
  content: z.string().max(MATERIAL_LIMITS.content).nullable().optional(),
};

export const createMaterialBodySchema = z.strictObject({
  title: z.string().trim().min(1, 'Required').max(MATERIAL_LIMITS.title),
  type: typeSchema,
  /** Must be DRAFT or left out; a material is published with `POST /:id/publish`. */
  status: statusSchema.optional(),
  visibility: visibilityBodySchema.optional(),
  ...metadataShape,
});
export type CreateMaterialBody = z.output<typeof createMaterialBodySchema>;

export const updateMaterialBodySchema = z
  .strictObject({
    expectedUpdatedAt: instant,
    title: z.string().trim().min(1, 'Required').max(MATERIAL_LIMITS.title).optional(),
    type: typeSchema.optional(),
    ...metadataShape,
  })
  .refine((body) => Object.keys(body).some((key) => key !== 'expectedUpdatedAt'), {
    error: 'Send at least one field to change',
  });
export type UpdateMaterialBody = z.output<typeof updateMaterialBodySchema>;

export const videoBodySchema = z.strictObject({
  videoType: z.literal('VIDEO_LINK'),
  videoUrl: z.string().trim().min(1, 'Required').max(2_048),
});
export type VideoBody = z.output<typeof videoBodySchema>;

export const createSectionBodySchema = z.strictObject({
  name: z.string().trim().min(1, 'Required').max(MATERIAL_LIMITS.name),
});
export const createTopicBodySchema = z.strictObject({
  sectionId: z.uuid(),
  name: z.string().trim().min(1, 'Required').max(MATERIAL_LIMITS.name),
});

// --- responses ---------------------------------------------------------------------------------

export const sectionSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
});
export const topicSchema = z.object({
  id: z.uuid(),
  sectionId: z.uuid(),
  name: z.string(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
});

const sectionWithTopicsSchema = sectionSchema.extend({
  topics: z.array(topicSchema.omit({ sectionId: true })),
});

export const optionsSchema = z.object({
  levels: z.array(named),
  categories: z.array(named),
  sections: z.array(sectionWithTopicsSchema),
  types: z.array(option),
  difficulties: z.array(option),
  visibilityTypes: z.array(option),
  statuses: z.array(option),
  videoProviders: z.array(z.string()),
  limits: z.object({
    maxFileBytes: z.number().int(),
    maxVideoBytes: z.number().int(),
    maxContentCharacters: z.number().int(),
    maxVisibilityCategories: z.number().int(),
    signedUrlTtlSeconds: z.number().int(),
  }),
});

export const materialSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string().nullable(),
  type: z.string(),
  level: named.nullable(),
  category: named.nullable(),
  section: named.nullable(),
  topic: named.nullable(),
  difficulty: difficultySchema.nullable(),
  visibility: z.object({
    type: visibilityTypeSchema,
    categoryIds: z.array(z.uuid()),
    categories: z.array(named),
  }),
  downloadAllowed: z.boolean(),
  status: statusSchema,
  hasSource: z.boolean(),
  fileName: z.string().nullable(),
  fileSize: z.number().int().nullable(),
  contentType: z.string().nullable(),
  externalUrl: z.string().nullable(),
  videoProvider: z.string().nullable(),
  /** ARTICLE only, detail responses only. */
  content: z.string().nullable().optional(),
  publishedAt: instant.nullable(),
  updatedAt: instant,
  createdAt: instant,
  createdBy: z.string().nullable(),
  allowedActions: z.array(z.enum(MATERIAL_ACTIONS)),
});
export type MaterialDto = z.output<typeof materialSchema>;

export const previewSchema = z.object({
  accessUrl: z.string().nullable(),
  content: z.string().nullable(),
  externalUrl: z.string().nullable(),
  expiresAt: instant.nullable(),
});
export type PreviewDto = z.output<typeof previewSchema>;

export const studentSummarySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string().nullable(),
  type: z.string(),
  level: named.nullable(),
  category: named.nullable(),
  section: named.nullable(),
  topic: named.nullable(),
  difficulty: difficultySchema.nullable(),
  downloadAllowed: z.boolean(),
  publishedAt: instant.nullable(),
});
export type StudentSummaryDto = z.output<typeof studentSummarySchema>;

export const studentDetailSchema = studentSummarySchema.extend({
  content: z.string().nullable(),
  accessUrl: z.string().nullable(),
  expiresAt: instant.nullable(),
  externalUrl: z.string().nullable(),
  videoProvider: z.string().nullable(),
  fileName: z.string().nullable(),
  contentType: z.string().nullable(),
  fileSize: z.number().int().nullable(),
});
export type StudentDetailDto = z.output<typeof studentDetailSchema>;

export const studentFiltersSchema = z.object({
  levels: z.array(named),
  categories: z.array(named),
  sections: z.array(
    sectionWithTopicsSchema.pick({ id: true, name: true }).extend({
      topics: z.array(named),
    }),
  ),
  types: z.array(option),
  difficulties: z.array(option),
});
export type StudentFiltersDto = z.output<typeof studentFiltersSchema>;

export const studentListResponseSchema = z.object({
  data: z.array(studentSummarySchema),
  meta: z.object({ pagination: pageMetaSchema, filters: studentFiltersSchema }),
});

export const downloadSchema = z.object({
  downloadUrl: z.string(),
  fileName: z.string(),
  expiresAt: instant,
});
export type DownloadDto = z.output<typeof downloadSchema>;
