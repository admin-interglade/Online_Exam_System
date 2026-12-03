import { z } from 'zod';

import {
  pageMetaSchema,
  paginationQuerySchema,
  sortQuerySchema,
} from '../../common/http/pagination.js';
import { emailSchema, idSchema, text } from '../../common/validation/schemas.js';

import {
  INDIAN_STATE_NAMES,
  isValidSchoolPhone,
  LOGO_CONTENT_TYPES,
  normalizeSchoolCode,
  SCHOOL_BOARD_CODES,
  SCHOOL_CODE_PATTERN,
  SCHOOL_FIELD_LIMITS,
  SCHOOL_GRADES,
  SCHOOL_STATUSES,
} from './school-rules.js';

/** API contract for school management (ADR 0008). DTOs are camelCase; bodies are strict. */

const CODE_MESSAGE = `Use ${String(SCHOOL_FIELD_LIMITS.codeMin)}–${String(SCHOOL_FIELD_LIMITS.codeMax)} letters, digits or hyphens, starting with a letter or digit.`;

export const schoolCodeSchema = z
  .string()
  .max(50)
  .transform(normalizeSchoolCode)
  .refine((code) => SCHOOL_CODE_PATTERN.test(code), { error: CODE_MESSAGE });

const phoneSchema = z
  .string()
  .max(SCHOOL_FIELD_LIMITS.phoneInput)
  .refine(isValidSchoolPhone, { error: 'Enter a phone number with 7–15 digits.' });

const gradesSchema = z
  .array(z.int().refine((grade) => SCHOOL_GRADES.includes(grade), { error: 'Unknown grade.' }))
  .min(1, { error: 'Select at least one grade.' })
  .max(SCHOOL_GRADES.length)
  .refine((grades) => new Set(grades).size === grades.length, {
    error: 'Each grade can be selected once.',
  });

export const schoolStatusSchema = z.enum(SCHOOL_STATUSES);
export const schoolBoardSchema = z.enum(SCHOOL_BOARD_CODES);
export const indianStateSchema = z.enum(INDIAN_STATE_NAMES, {
  error: 'Choose a state from the list.',
});

const editableFields = {
  name: text(SCHOOL_FIELD_LIMITS.name),
  board: schoolBoardSchema,
  address: text(SCHOOL_FIELD_LIMITS.address),
  city: text(SCHOOL_FIELD_LIMITS.city),
  state: indianStateSchema,
  contactPerson: text(SCHOOL_FIELD_LIMITS.contactPerson),
  email: emailSchema,
  phone: phoneSchema,
  /** Reference returned by `POST /schools/logos`; null for no logo. */
  logoId: idSchema.nullable(),
  grades: gradesSchema,
};

// --- DTOs -----------------------------------------------------------------------------------

export const schoolLogoSchema = z.object({
  id: idSchema,
  contentType: z.enum(LOGO_CONTENT_TYPES),
  sizeBytes: z.int(),
});

export const schoolSchema = z
  .object({
    id: idSchema,
    code: z.string(),
    name: z.string(),
    /** Null only for schools created before onboarding existed (see ADR 0008). */
    board: schoolBoardSchema.nullable(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    state: z.string().nullable(),
    contactPerson: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    logo: schoolLogoSchema.nullable(),
    grades: z.array(z.int()),
    status: schoolStatusSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'School' });

export type SchoolDto = z.infer<typeof schoolSchema>;

export const schoolOptionsSchema = z
  .object({
    boards: z.array(z.object({ code: schoolBoardSchema, name: z.string() })),
    states: z.array(z.string()),
    grades: z.array(z.int()),
    statuses: z.array(schoolStatusSchema),
    code: z.object({
      minLength: z.int(),
      maxLength: z.int(),
      pattern: z.string(),
    }),
    logo: z.object({
      contentTypes: z.array(z.enum(LOGO_CONTENT_TYPES)),
      maxBytes: z.int(),
    }),
    export: z.object({ maxRows: z.int() }),
  })
  .meta({ id: 'SchoolOptions' });

export type SchoolOptionsDto = z.infer<typeof schoolOptionsSchema>;

// --- list and export ------------------------------------------------------------------------

export const SCHOOL_SORT_FIELDS = ['name', 'code', 'city', 'state', 'createdAt'] as const;

const filterFields = {
  q: z.string().trim().max(100).optional(),
  status: schoolStatusSchema.optional(),
  board: schoolBoardSchema.optional(),
  state: indianStateSchema.optional(),
  city: z.string().trim().min(1).max(SCHOOL_FIELD_LIMITS.city).optional(),
  sort: sortQuerySchema(SCHOOL_SORT_FIELDS, 'name'),
};

export const listSchoolsQuerySchema = paginationQuerySchema.extend(filterFields).strict();
export type ListSchoolsQuery = z.infer<typeof listSchoolsQuerySchema>;

export const exportSchoolsQuerySchema = z.strictObject(filterFields);
export type ExportSchoolsQuery = z.infer<typeof exportSchoolsQuerySchema>;

export const schoolPageSchema = z
  .object({ items: z.array(schoolSchema), page: pageMetaSchema })
  .meta({ id: 'SchoolPage' });

export type SchoolPageDto = z.infer<typeof schoolPageSchema>;

// --- create and update ----------------------------------------------------------------------

export const CODE_SOURCES = ['GENERATED', 'MANUAL'] as const;

export const createSchoolBodySchema = z
  .strictObject({
    /** Client-generated per form; a retry with the same id returns the school already created. */
    requestId: idSchema,
    /**
     * GENERATED: `code` came from `GET /schools/code-suggestion`; if another school took it in
     * the meantime the server picks a new one. MANUAL: a taken code is a 409.
     */
    codeSource: z.enum(CODE_SOURCES),
    code: schoolCodeSchema,
    status: schoolStatusSchema.default('ACTIVE'),
    ...editableFields,
    logoId: idSchema.nullable().default(null),
  })
  .meta({ id: 'CreateSchoolRequest' });

export type CreateSchoolBody = z.infer<typeof createSchoolBodySchema>;

/** The code and status are not editable here (status has its own actions). */
export const updateSchoolBodySchema = z
  .strictObject(editableFields)
  .partial()
  .refine((body) => Object.keys(body).length > 0, { error: 'Change at least one field.' })
  .meta({ id: 'UpdateSchoolRequest' });

export type UpdateSchoolBody = z.infer<typeof updateSchoolBodySchema>;

export const schoolParamsSchema = z.object({ id: idSchema });

// --- codes ----------------------------------------------------------------------------------

export const codeSuggestionSchema = z
  .object({ code: z.string() })
  .meta({ id: 'SchoolCodeSuggestion' });

export const codeAvailabilityQuerySchema = z.strictObject({ code: schoolCodeSchema });

export const codeAvailabilitySchema = z
  .object({ code: z.string(), available: z.boolean() })
  .meta({ id: 'SchoolCodeAvailability' });
