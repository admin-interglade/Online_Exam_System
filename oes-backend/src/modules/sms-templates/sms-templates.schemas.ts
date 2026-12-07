import { z } from 'zod';

import { paginationQuerySchema, sortQuerySchema } from '../../common/http/pagination.js';
import { text } from '../../common/validation/schemas.js';
import { EMAIL_LANGUAGE_CODES } from '../email-templates/index.js';

import { MESSAGE_EVENT_TYPES } from './message-events.catalog.js';
import {
  DLT_TEMPLATE_ID_PATTERN,
  SAVE_STATUSES,
  SMS_TEMPLATE_LIMITS,
  TEMPLATE_STATUSES,
} from './sms-templates.rules.js';

/** API contract of SMS template management (docs/messaging-api.md). */

const eventTypeSchema = z.enum(MESSAGE_EVENT_TYPES);
const languageSchema = z.enum(EMAIL_LANGUAGE_CODES);
const statusSchema = z.enum(TEMPLATE_STATUSES);
const versionNumberSchema = z.number().int().min(1);

const sampleDataSchema = z
  .record(
    z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9]*$/)
      .max(50),
    z.union([z.string().max(500), z.number(), z.boolean()]),
  )
  .refine((value) => Object.keys(value).length <= 50, 'At most 50 values');

/** Blank means "not set": an empty field in the form is not an ID. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value));

const contentShape = {
  templateText: z
    .string()
    .max(SMS_TEMPLATE_LIMITS.templateText)
    .refine((value) => value.trim() !== '', 'Required'),
  dltTemplateId: optionalText(SMS_TEMPLATE_LIMITS.dltTemplateId).refine(
    (value) => value === null || DLT_TEMPLATE_ID_PATTERN.test(value),
    'Use 4 to 30 letters, digits, hyphens or underscores',
  ),
  dltApprovedText: optionalText(SMS_TEMPLATE_LIMITS.dltApprovedText),
};

// --- requests -----------------------------------------------------------------------------------

export const templateParamsSchema = z.object({ templateId: z.uuid() });
export const versionParamsSchema = z.object({
  templateId: z.uuid(),
  version: z.coerce.number().int().min(1),
});
export const noQuerySchema = z.strictObject({});

export const SMS_TEMPLATE_SORT_FIELDS = [
  'templateName',
  'eventType',
  'createdAt',
  'updatedAt',
] as const;

export const listTemplatesQuerySchema = paginationQuerySchema.extend({
  /** Template name, text or DLT template ID. */
  q: z.string().trim().max(100).optional(),
  eventType: eventTypeSchema.optional(),
  language: languageSchema.optional(),
  status: statusSchema.optional(),
  sort: sortQuerySchema(SMS_TEMPLATE_SORT_FIELDS, '-updatedAt'),
});
export type ListTemplatesQuery = z.infer<typeof listTemplatesQuerySchema>;

/** ACTIVE is not accepted here: use PATCH …/status. Without a name the event's label is used. */
export const createTemplateBodySchema = z.strictObject({
  templateName: text(SMS_TEMPLATE_LIMITS.name).optional(),
  eventType: eventTypeSchema,
  language: languageSchema,
  ...contentShape,
  status: z.enum(SAVE_STATUSES).default('DRAFT'),
});
export type CreateTemplateBody = z.infer<typeof createTemplateBodySchema>;

/** The event type and language of a template never change. */
export const updateTemplateBodySchema = z.strictObject({
  templateName: text(SMS_TEMPLATE_LIMITS.name).optional(),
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

/** Validation and preview of a template that is not saved yet. */
export const previewDraftBodySchema = z.strictObject({
  eventType: eventTypeSchema,
  ...contentShape,
  sampleData: sampleDataSchema.optional(),
});
export type PreviewDraftBody = z.infer<typeof previewDraftBodySchema>;

// --- responses ----------------------------------------------------------------------------------

const personSchema = z.object({ id: z.uuid(), name: z.string().nullable() }).nullable();
const encodingSchema = z.enum(['GSM_7', 'UNICODE']);

export const placeholderSchema = z.object({
  name: z.string(),
  description: z.string(),
  required: z.boolean(),
  sample: z.string(),
});

export const validationSchema = z
  .object({
    valid: z.boolean(),
    /** Of the message rendered with sample values, as an operator counts it. */
    characterCount: z.number().int(),
    encoding: encodingSchema,
    segments: z.number().int(),
    usedPlaceholders: z.array(z.string()),
    unsupportedPlaceholders: z.array(z.string()),
    invalidPlaceholders: z.array(z.string()),
    missingRequiredPlaceholders: z.array(z.string()),
    dltValidation: z.object({ valid: z.boolean(), message: z.string().nullable() }),
  })
  .meta({ id: 'SmsTemplateValidation' });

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
    templateText: z.string(),
    dltTemplateId: z.string().nullable(),
    /** ACTIVE while any version is active; otherwise the latest version's status. */
    status: statusSchema,
    latestVersionStatus: statusSchema,
    activeVersion: versionNumberSchema.nullable(),
    createdBy: personSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'SmsTemplateSummary' });
export type TemplateSummaryDto = z.infer<typeof templateSummarySchema>;

export const templateSchema = templateSummarySchema
  .extend({
    dltApprovedText: z.string().nullable(),
    updatedBy: personSchema,
    validation: validationSchema,
    placeholders: z.array(placeholderSchema),
  })
  .meta({ id: 'SmsTemplate' });
export type TemplateDto = z.infer<typeof templateSchema>;

export const versionSummarySchema = z
  .object({
    version: versionNumberSchema,
    templateText: z.string(),
    dltTemplateId: z.string().nullable(),
    status: statusSchema,
    isActive: z.boolean(),
    createdBy: personSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    activatedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'SmsTemplateVersionSummary' });
export type VersionSummaryDto = z.infer<typeof versionSummarySchema>;

export const templateOptionsSchema = z.object({
  eventTypes: z.array(
    z.object({
      code: z.string(),
      label: z.string(),
      description: z.string(),
      /** Students cannot opt out of this event. */
      mandatory: z.boolean(),
      /** A failed message of this event is repeated as an email. */
      emailFallback: z.boolean(),
      placeholders: z.array(placeholderSchema),
    }),
  ),
  languages: z.array(z.object({ code: z.string(), label: z.string() })),
  statuses: z.array(statusSchema),
  saveStatuses: z.array(z.enum(SAVE_STATUSES)),
  /** Whether a DLT template ID is mandatory before activation. */
  dltRequired: z.boolean(),
  limits: z.object({
    templateName: z.number().int(),
    templateText: z.number().int(),
    dltTemplateId: z.number().int(),
    dltApprovedText: z.number().int(),
  }),
});

export const previewSchema = z
  .object({
    /** The saved version that was rendered; null for unsaved content. */
    version: versionNumberSchema.nullable(),
    /** The message as a recipient would get it, with the sample values. */
    text: z.string(),
    characterCount: z.number().int(),
    encoding: encodingSchema,
    segments: z.number().int(),
    sampleData: z.record(z.string(), z.string()),
    /** Placeholders without a sample value; they appear as `[name]` in the text. */
    unresolvedPlaceholders: z.array(z.string()),
    validation: validationSchema,
  })
  .meta({ id: 'SmsTemplatePreview' });
export type PreviewDto = z.infer<typeof previewSchema>;
