import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';
import { emailSchema, idParamsSchema, text } from '../../common/validation/schemas.js';
import { isValidMobile, normalizeMobile } from '../auth/index.js';

import { CONTACT_CHANNELS, CONTACT_STATUSES, CONTACT_TOPICS } from './contact-requests.tables.js';

/** Removes control characters (keeps line breaks and tabs in free text when asked). */
function withoutControlCharacters(value: string, keepNewlines: boolean): string {
  return Array.from(value)
    .filter((char) => {
      const code = char.charCodeAt(0);
      const control = code < 0x20 || code === 0x7f;
      return !control || (keepNewlines && (char === '\n' || char === '\r' || char === '\t'));
    })
    .join('');
}

const line = (max: number) =>
  text(max).transform((value) => withoutControlCharacters(value, false).trim());

export const CONTACT_FIELD_LIMITS = { name: 100, school: 200, message: 2000, preferredTime: 100 };

/**
 * Public enquiry (OES-32). snake_case, exactly as the approved API reference and the built
 * frontend send it. `strictObject` rejects unknown fields (no status, user or organization can
 * be injected).
 */
export const createContactRequestBodySchema = z
  .strictObject({
    name: line(CONTACT_FIELD_LIMITS.name),
    email: emailSchema,
    phone: z
      .string()
      .trim()
      .max(25)
      .refine(isValidMobile, { error: 'must be a phone number with 7–15 digits' })
      .transform(normalizeMobile),
    school: line(CONTACT_FIELD_LIMITS.school).optional(),
    enquiry_type: z.enum(CONTACT_TOPICS),
    message: text(CONTACT_FIELD_LIMITS.message).transform((value) =>
      withoutControlCharacters(value, true).trim(),
    ),
    preferred_time: line(CONTACT_FIELD_LIMITS.preferredTime).optional(),
    /** One-time CAPTCHA token; verified with the provider, never stored or logged. */
    captcha_token: z.string().min(1).max(4096),
  })
  .meta({ id: 'CreateContactRequest' });
export type CreateContactRequestBody = z.infer<typeof createContactRequestBodySchema>;

/**
 * Response of the public submission: `{ success: true, data: { reference_no } }`. `success` is
 * the one addition to the standard `{ data }` envelope, kept for the OES-32 API reference and
 * the built contact form (ADR 0006).
 */
export const contactReceiptResponseSchema = z
  .object({ success: z.literal(true), data: z.object({ reference_no: z.string() }) })
  .meta({ id: 'ContactRequestReceipt' });

export const contactRequestSchema = z
  .object({
    id: z.uuid(),
    referenceNo: z.string(),
    channel: z.enum(CONTACT_CHANNELS),
    topic: z.enum(CONTACT_TOPICS),
    name: z.string(),
    email: z.string(),
    phone: z.string(),
    schoolName: z.string().nullable(),
    message: z.string(),
    preferredTime: z.string().nullable(),
    status: z.enum(CONTACT_STATUSES),
    handledBy: z.uuid().nullable(),
    handledAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'ContactRequest' });
export type ContactRequestDto = z.infer<typeof contactRequestSchema>;

export const listContactRequestsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(CONTACT_STATUSES).optional(),
  topic: z.enum(CONTACT_TOPICS).optional(),
  channel: z.enum(CONTACT_CHANNELS).optional(),
  /** Alias of `pageSize` (the API reference calls it `limit`). */
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListContactRequestsQuery = z.infer<typeof listContactRequestsQuerySchema>;

/** A request can move between IN_PROGRESS and CLOSED; nothing goes back to NEW. */
export const updateContactStatusBodySchema = z
  .strictObject({ status: z.enum(['IN_PROGRESS', 'CLOSED']) })
  .meta({ id: 'UpdateContactRequestStatus' });
export type UpdateContactStatusBody = z.infer<typeof updateContactStatusBodySchema>;

export const contactStatusResultSchema = z
  .object({
    id: z.uuid(),
    referenceNo: z.string(),
    status: z.enum(CONTACT_STATUSES),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'ContactRequestStatus' });

export const contactRequestParamsSchema = idParamsSchema;
