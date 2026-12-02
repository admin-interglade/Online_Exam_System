import { z } from 'zod';

/**
 * API contract for contact verification (OES-34). The student is identified by the signed
 * registration-flow cookie, never by an id in the body (the ticket's `studentId` is therefore
 * not accepted: a client-supplied id is not proof of identity).
 */

export const contactTypeSchema = z.enum(['email', 'mobile']);

export const sendOtpBodySchema = z
  .strictObject({ type: contactTypeSchema })
  .meta({ id: 'SendOtpRequest' });

export const resendOtpBodySchema = z
  .strictObject({ verificationId: z.uuid() })
  .meta({ id: 'ResendOtpRequest' });

export const verifyOtpBodySchema = z
  .strictObject({
    verificationId: z.uuid(),
    otp: z.string().regex(/^\d{6}$/, { error: 'Enter the 6-digit code.' }),
  })
  .meta({ id: 'VerifyOtpRequest' });

export const NEXT_STEPS = ['VERIFY_CONTACT', 'PAY_REGISTRATION_FEE'] as const;

export const channelStateSchema = z
  .object({
    type: contactTypeSchema,
    status: z.enum(['NOT_SENT', 'PENDING', 'VERIFIED', 'EXPIRED', 'FAILED']),
    failureReason: z.enum(['ATTEMPTS_EXCEEDED', 'DELIVERY_FAILED']).nullable(),
    /** Masked, e.g. `a***@example.com` or `******3210`. The full value is never returned. */
    destination: z.string(),
    verificationId: z.uuid().nullable(),
    expiresInSeconds: z.int().nullable(),
    attemptsRemaining: z.int(),
    resendsRemaining: z.int(),
    resendAvailableInSeconds: z.int().nullable(),
  })
  .meta({ id: 'ContactVerificationChannel' });

export type ChannelStateDto = z.infer<typeof channelStateSchema>;

export const verificationStatusSchema = z
  .object({
    /** True only when every required contact method is verified (server-decided). */
    complete: z.boolean(),
    nextStep: z.enum(NEXT_STEPS),
    channels: z.array(channelStateSchema),
    policy: z.object({
      otpLength: z.int(),
      ttlSeconds: z.int(),
      maxAttempts: z.int(),
      maxResends: z.int(),
      resendCooldownSeconds: z.int(),
    }),
  })
  .meta({ id: 'ContactVerificationStatus' });

export type VerificationStatusDto = z.infer<typeof verificationStatusSchema>;

export const sendOtpResultSchema = channelStateSchema
  .extend({
    /** False when a code had already been issued: use resend-otp for a new one. */
    sent: z.boolean(),
  })
  .meta({ id: 'SendOtpResult' });

export const verifyOtpResultSchema = z
  .object({
    type: contactTypeSchema,
    status: z.literal('VERIFIED'),
    complete: z.boolean(),
    nextStep: z.enum(NEXT_STEPS),
  })
  .meta({ id: 'VerifyOtpResult' });

export type VerifyOtpResultDto = z.infer<typeof verifyOtpResultSchema>;
