import { z } from 'zod';

import { PASSWORD_POLICY } from '../../common/security/password.js';
import { emailSchema, text } from '../../common/validation/schemas.js';
import { FIELD_LIMITS, isValidMobile, normalizeMobile } from '../auth/registration.rules.js';

import {
  classifyRequestKey,
  EDITABLE_FIELDS,
  PHOTO_CONTENT_TYPES,
  PHOTO_LIMITS,
} from './student-profile.rules.js';

/** R8 response and R9 response: the same shape, so the client replaces its copy wholesale. */
export const studentProfileSchema = z
  .object({
    id: z.uuid(),
    /** Null until a photo is set. `url` is an in-app path served only to the student. */
    photo: z.object({ url: z.string(), updatedAt: z.iso.datetime() }).nullable(),
    /** LOCKED: read-only for the student. */
    personal: z.object({
      name: z.string(),
      dateOfBirth: z.string(),
      grade: z.object({ value: z.int(), label: z.string() }),
      gender: z.string(),
      school: z.object({ name: z.string(), listed: z.boolean() }),
    }),
    /** EDITABLE. */
    contact: z.object({
      email: z.string(),
      mobile: z.string(),
      emailVerified: z.boolean(),
      mobileVerified: z.boolean(),
      parentGuardianName: z.string(),
    }),
    address: z.string(),
    policy: z.object({
      photo: z.object({
        maxBytes: z.int(),
        allowedTypes: z.array(z.string()),
      }),
      password: z.object({ minLength: z.int(), maxLength: z.int() }),
    }),
  })
  .meta({ id: 'StudentProfile' });

export type StudentProfileDto = z.infer<typeof studentProfileSchema>;

const photoSchema = z.strictObject({
  contentType: z.enum(PHOTO_CONTENT_TYPES),
  /** Standard base64 of the file bytes, without a `data:` prefix. */
  data: z
    .string()
    .min(1)
    .max(Math.ceil((PHOTO_LIMITS.maxBytes * 4) / 3) + 8),
});

/**
 * R9 body: a partial update. Only editable fields are accepted. A locked or unknown key is
 * rejected with a field-level error (never silently ignored), so a client cannot believe it
 * changed something.
 */
export const updateStudentProfileBodySchema = z
  .looseObject({
    email: emailSchema.optional(),
    mobile: z
      .string()
      .max(FIELD_LIMITS.mobileInput)
      .refine(isValidMobile, {
        error: `Enter a mobile number with ${FIELD_LIMITS.mobileDigitsMin}–${FIELD_LIMITS.mobileDigitsMax} digits.`,
      })
      .transform(normalizeMobile)
      .optional(),
    parentGuardianName: text(FIELD_LIMITS.parentGuardianName, FIELD_LIMITS.nameMin).optional(),
    address: text(FIELD_LIMITS.address).optional(),
    photo: photoSchema.optional(),
  })
  .superRefine((body, ctx) => {
    for (const key of Object.keys(body)) {
      const verdict = classifyRequestKey(key);
      if (verdict === 'accepted') continue;
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message:
          verdict === 'locked'
            ? 'This field is locked and can only be changed by an administrator.'
            : 'This field is not part of the student profile.',
      });
    }
    if (!EDITABLE_FIELDS.some((field) => body[field] !== undefined)) {
      ctx.addIssue({ code: 'custom', path: [], message: 'Send at least one field to update.' });
    }
  })
  .meta({ id: 'UpdateStudentProfileRequest' });

export type UpdateStudentProfileBody = z.infer<typeof updateStudentProfileBodySchema>;

/** Used for the response policy (the frontend shows the same limits). */
export const PROFILE_POLICY = {
  photo: { maxBytes: PHOTO_LIMITS.maxBytes, allowedTypes: [...PHOTO_CONTENT_TYPES] },
  password: { minLength: PASSWORD_POLICY.minLength, maxLength: PASSWORD_POLICY.maxLength },
} as const;
