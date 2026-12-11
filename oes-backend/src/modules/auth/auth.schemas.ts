import { z } from 'zod';

import { PASSWORD_POLICY } from '../../common/security/password.js';
import { emailSchema, text } from '../../common/validation/schemas.js';

import {
  ACCOUNT_STATUSES,
  FIELD_LIMITS,
  GENDERS,
  isValidMobile,
  MAX_GRADE,
  MIN_GRADE,
} from './registration.rules.js';

/**
 * API contract for student self-registration (OES-33).
 *
 * The ticket lists request fields in snake_case (`date_of_birth`, `school_id`, …). The API
 * uses camelCase, per docs/api-conventions.md: `dateOfBirth`, `schoolId`, `schoolNameOther`,
 * `parentGuardianName`.
 */

export const registerStudentBodySchema = z
  .strictObject({
    name: text(FIELD_LIMITS.name, FIELD_LIMITS.nameMin),
    dateOfBirth: z.iso.date({ error: 'Enter a valid date in the format YYYY-MM-DD.' }),
    /**
     * Accepted because the client may send what it displayed, but NEVER trusted or stored:
     * the server calculates the authoritative age from `dateOfBirth`.
     */
    age: z.int().min(0).max(150).optional(),
    grade: z.int().min(MIN_GRADE).max(MAX_GRADE),
    gender: z.enum(GENDERS),
    schoolId: z.uuid().nullish(),
    schoolNameOther: text(FIELD_LIMITS.schoolNameOther).nullish(),
    parentGuardianName: text(FIELD_LIMITS.parentGuardianName, FIELD_LIMITS.nameMin),
    email: emailSchema,
    mobile: z
      .string()
      .max(FIELD_LIMITS.mobileInput)
      .refine(isValidMobile, {
        error: `Enter a mobile number with ${FIELD_LIMITS.mobileDigitsMin}–${FIELD_LIMITS.mobileDigitsMax} digits.`,
      }),
    address: text(FIELD_LIMITS.address),
    // Never trimmed or otherwise altered: every character counts (NIST SP 800-63B).
    password: z
      .string()
      .min(PASSWORD_POLICY.minLength, {
        error: `Use at least ${PASSWORD_POLICY.minLength} characters.`,
      })
      .max(PASSWORD_POLICY.maxLength),
  })
  .superRefine((body, ctx) => {
    const hasSchool = body.schoolId != null;
    const hasOther = body.schoolNameOther != null;
    if (hasSchool === hasOther) {
      ctx.addIssue({
        code: 'custom',
        path: [hasSchool ? 'schoolNameOther' : 'schoolId'],
        message: hasSchool
          ? 'Send either schoolId or schoolNameOther, not both.'
          : 'Select a school, or choose Other and enter its name.',
      });
    }
  })
  .meta({ id: 'RegisterStudentRequest' });

export type RegisterStudentBody = z.infer<typeof registerStudentBodySchema>;

/** Only what the client needs next. No personal data is echoed back. */
export const registrationResultSchema = z
  .object({
    accountId: z.uuid(),
    status: z.enum(ACCOUNT_STATUSES),
    category: z.object({
      /** `PENDING_REVIEW`: no single category matched; an admin will assign one. */
      status: z.enum(['ASSIGNED', 'PENDING_REVIEW']),
      id: z.uuid().nullable(),
      name: z.string().nullable(),
    }),
  })
  .meta({ id: 'StudentRegistrationResult' });

export type RegistrationResultDto = z.infer<typeof registrationResultSchema>;

const labelledOption = <T extends z.ZodType>(value: T) => z.object({ value, label: z.string() });

export const registrationOptionsSchema = z
  .object({
    schools: z.array(z.object({ id: z.uuid(), name: z.string(), city: z.string().nullable() })),
    grades: z.array(labelledOption(z.int())),
    genders: z.array(labelledOption(z.enum(GENDERS))),
    /** Inclusive age bounds checked against the date of birth. */
    ageRange: z.object({ min: z.int(), max: z.int() }),
    /** The date ages are counted on: the age cut-off date, or today when none is set. */
    ageAsOf: z.iso.date(),
    passwordPolicy: z.object({ minLength: z.int(), maxLength: z.int() }),
  })
  .meta({ id: 'StudentRegistrationOptions' });

export type RegistrationOptionsDto = z.infer<typeof registrationOptionsSchema>;
