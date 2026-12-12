import { z } from 'zod';

import { emailSchema, text } from '../../common/validation/schemas.js';
import { isValidMobile, normalizeMobile } from '../auth/index.js';

/**
 * Competition enrolment (frontend contract
 * oes-frontend/docs/api-contracts/competition-registration.md). The guardian, contact and address
 * are stored on the registration only; the student profile is not changed.
 */
export const examRegistrationParamsSchema = z.object({ examId: z.uuid() });

export const createExamRegistrationBodySchema = z.strictObject({
  parentGuardianName: text(120),
  email: emailSchema,
  mobile: z
    .string()
    .trim()
    .max(25)
    .refine(isValidMobile, { error: 'Enter a valid mobile number' })
    .transform(normalizeMobile)
    .pipe(z.string().max(20)),
  address: z.strictObject({
    line: text(300),
    city: text(80),
    region: text(80),
    postalCode: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9 -]{3,10}$/, '3 to 10 letters, digits, spaces or hyphens'),
  }),
});
export type CreateExamRegistrationBody = z.infer<typeof createExamRegistrationBodySchema>;

export const examRegistrationSchema = z
  .object({
    registrationId: z.uuid(),
    examId: z.uuid(),
    status: z.enum(['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED']),
  })
  .meta({ id: 'ExamRegistration' });
export type ExamRegistrationDto = z.infer<typeof examRegistrationSchema>;
