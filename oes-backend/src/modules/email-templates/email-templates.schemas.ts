import { z } from 'zod';

import { paginationQuerySchema, sortQuerySchema } from '../../common/http/pagination.js';
import { emailSchema, text } from '../../common/validation/schemas.js';

import { EMAIL_EVENT_TYPES, EMAIL_LANGUAGE_CODES } from './email-templates.catalog.js';
import { SAVE_STATUSES, TEMPLATE_LIMITS, TEMPLATE_STATUSES } from './email-templates.rules.js';

/** API contract of email template management (docs/email-notifications-api.md). */

const eventTypeSchema = z.enum(EMAIL_EVENT_TYPES);
const languageSchema = z.enum(EMAIL_LANGUAGE_CODES);
const statusSchema = z.enum(TEMPLATE_STATUSES);
const versionNumberSchema = z.number().int().min(1);

/** A body keeps its whitespace (it is markup or laid-out text) but may not be blank. */
const body = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => value.trim() !== '', 'Required');

/** Placeholder values an admin supplies for a preview or a test email. */
const sampleDataSchema = z
  .record(
    z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9]*$/)
      .max(50),
    z.union([z.string().max(500), z.number(), z.boolean()]),
  )
  .refine((value) => Object.keys(value).length <= 50, 'At most 50 values');

// --- requests -----------------------------------------------------------------------------------

export const templateParamsSchema = z.object({ templateId: z.uuid() });
export const versionParamsSchema = z.object({
  templateId: z.uuid(),
  version: z.coerce.number().int().min(1),
});
export const noQuerySchema = z.strictObject({});

export const TEMPLATE_SORT_FIELDS = [
  'templateName',
  'eventType',
  'createdAt',
  'updatedAt',
] as const;

export const listTemplatesQuerySchema = paginationQuerySchema.extend({
  /** Template name or subject. */
  q: z.string().trim().max(100).optional(),
  eventType: eventTypeSchema.optional(),
  language: languageSchema.optional(),
  status: statusSchema.optional(),
  sort: sortQuerySchema(TEMPLATE_SORT_FIELDS, '-updatedAt'),
});
export type ListTemplatesQuery = z.infer<typeof listTemplatesQuerySchema>;

const contentShape = {
  subject: text(TEMPLATE_LIMITS.subject),
  htmlBody: body(TEMPLATE_LIMITS.htmlBody),
  textBody: body(TEMPLATE_LIMITS.textBody),
};

/** `strictObject` rejects unknown fields. ACTIVE is not accepted here: use PATCH …/status. */
export const createTemplateBodySchema = z.strictObject({
  templateName: text(TEMPLATE_LIMITS.name),
  eventType: eventTypeSchema,
  language: languageSchema,
  ...contentShape,
  status: z.enum(SAVE_STATUSES).default('DRAFT'),
});
export type CreateTemplateBody = z.infer<typeof createTemplateBodySchema>;

/** The event type and language of a template never change. */
export const updateTemplateBodySchema = z.strictObject({
  templateName: text(TEMPLATE_LIMITS.name),
  ...contentShape,
  status: z.enum(SAVE_STATUSES).default('DRAFT'),
  /** The latest version the editor loaded. A newer one on the server answers 409. */
  baseVersion: versionNumberSchema.optional(),
});
export type UpdateTemplateBody = z.infer<typeof updateTemplateBodySchema>;

export const changeStatusBodySchema = z.strictObject({
  status: z.enum(['ACTIVE', 'INACTIVE']),
  /** Which version to activate. Default: the latest. Ignored when deactivating. */
  version: versionNumberSchema.optional(),
});
export type ChangeStatusBody = z.infer<typeof changeStatusBodySchema>;

/** Preview of a saved template; `content` previews unsaved edits of it instead. */
export const previewTemplateBodySchema = z.strictObject({
  sampleData: sampleDataSchema.optional(),
  version: versionNumberSchema.optional(),
  content: z.strictObject(contentShape).optional(),
});
export type PreviewTemplateBody = z.infer<typeof previewTemplateBodySchema>;

/** Preview of a template that is not saved yet. */
export const previewDraftBodySchema = z.strictObject({
  eventType: eventTypeSchema,
  ...contentShape,
  sampleData: sampleDataSchema.optional(),
});
export type PreviewDraftBody = z.infer<typeof previewDraftBodySchema>;

export const sendTestBodySchema = z.strictObject({
  recipientEmail: emailSchema,
  /** One id per click, so a repeated submission sends one email. */
  requestId: z.uuid(),
  version: versionNumberSchema.optional(),
  sampleData: sampleDataSchema.optional(),
});
export type SendTestBody = z.infer<typeof sendTestBodySchema>;

// --- responses ----------------------------------------------------------------------------------

const personSchema = z.object({ id: z.uuid(), name: z.string().nullable() }).nullable();

export const placeholderSchema = z.object({
  name: z.string(),
  description: z.string(),
  required: z.boolean(),
  sample: z.string(),
});

export const validationSchema = z
  .object({
    valid: z.boolean(),
    usedPlaceholders: z.array(z.string()),
    unsupportedPlaceholders: z.array(z.string()),
    invalidPlaceholders: z.array(z.string()),
    missingRequiredPlaceholders: z.array(
      z.object({ name: z.string(), missingIn: z.array(z.enum(['htmlBody', 'textBody'])) }),
    ),
  })
  .meta({ id: 'EmailTemplateValidation' });

export const templateSummarySchema = z
  .object({
    id: z.uuid(),
    templateName: z.string(),
    eventType: z.string(),
    eventLabel: z.string(),
    language: z.string(),
    languageLabel: z.string(),
    /** The latest version: the one an edit continues from. */
    version: versionNumberSchema,
    subject: z.string(),
    /** ACTIVE while any version is active; otherwise the latest version's status. */
    status: statusSchema,
    latestVersionStatus: statusSchema,
    /** The version new emails are created with, or null when none is active. */
    activeVersion: versionNumberSchema.nullable(),
    createdBy: personSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'EmailTemplateSummary' });
export type TemplateSummaryDto = z.infer<typeof templateSummarySchema>;

export const templateSchema = templateSummarySchema
  .extend({
    htmlBody: z.string(),
    textBody: z.string(),
    updatedBy: personSchema,
    validation: validationSchema,
    placeholders: z.array(placeholderSchema),
  })
  .meta({ id: 'EmailTemplate' });
export type TemplateDto = z.infer<typeof templateSchema>;

export const versionSummarySchema = z
  .object({
    version: versionNumberSchema,
    subject: z.string(),
    status: statusSchema,
    isActive: z.boolean(),
    createdBy: personSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    activatedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'EmailTemplateVersionSummary' });
export type VersionSummaryDto = z.infer<typeof versionSummarySchema>;

export const versionSchema = versionSummarySchema
  .extend({ htmlBody: z.string(), textBody: z.string(), validation: validationSchema })
  .meta({ id: 'EmailTemplateVersion' });
export type VersionDto = z.infer<typeof versionSchema>;

export const templateOptionsSchema = z.object({
  eventTypes: z.array(
    z.object({
      code: z.string(),
      label: z.string(),
      description: z.string(),
      placeholders: z.array(placeholderSchema),
    }),
  ),
  languages: z.array(z.object({ code: z.string(), label: z.string() })),
  statuses: z.array(statusSchema),
  /** Statuses a save may ask for. */
  saveStatuses: z.array(z.enum(SAVE_STATUSES)),
  limits: z.object({
    templateName: z.number().int(),
    subject: z.number().int(),
    htmlBody: z.number().int(),
    textBody: z.number().int(),
  }),
});

export const previewSchema = z
  .object({
    /** The saved version that was rendered; null for unsaved content. */
    version: versionNumberSchema.nullable(),
    subject: z.string(),
    html: z.string(),
    text: z.string(),
    /** The values used: the event's samples, overridden by the request's `sampleData`. */
    sampleData: z.record(z.string(), z.string()),
    /** Placeholders without a sample value; they appear as `[name]` in the output. */
    unresolvedPlaceholders: z.array(z.string()),
    validation: validationSchema,
  })
  .meta({ id: 'EmailTemplatePreview' });
export type PreviewDto = z.infer<typeof previewSchema>;

export const testResultSchema = z.object({
  status: z.literal('SENT'),
  recipientEmail: z.string(),
  subject: z.string(),
  version: versionNumberSchema,
  sentAt: z.iso.datetime(),
  /** True when this `requestId` was already sent: nothing new went out. */
  replayed: z.boolean(),
});
export type TestResultDto = z.infer<typeof testResultSchema>;
