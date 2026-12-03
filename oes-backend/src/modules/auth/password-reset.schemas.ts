import { z } from 'zod';

import { PASSWORD_POLICY } from '../../common/security/password.js';
import { emailSchema } from '../../common/validation/schemas.js';

import { FIELD_LIMITS, isValidMobile } from './registration.rules.js';

/**
 * API contract for password recovery and change (approved references R3, R4, R5).
 * `strictObject` rejects unknown fields. Passwords are never trimmed or altered.
 */

export const PASSWORD_RESET_METHODS = ['email', 'mobile'] as const;

const MOBILE_MESSAGE = `Enter a mobile number with ${String(FIELD_LIMITS.mobileDigitsMin)}–${String(FIELD_LIMITS.mobileDigitsMax)} digits.`;

const mobileSchema = z
  .string()
  .max(FIELD_LIMITS.mobileInput)
  .refine(isValidMobile, { error: MOBILE_MESSAGE });

/** Length bounds only; the full policy needs the account and is checked by the service. */
const newPasswordSchema = z
  .string()
  .min(PASSWORD_POLICY.minLength, {
    error: `Use at least ${String(PASSWORD_POLICY.minLength)} characters.`,
  })
  .max(PASSWORD_POLICY.maxLength);

const confirmMismatch = (
  body: { newPassword: string; confirmPassword: string },
  ctx: z.RefinementCtx,
) => {
  if (body.newPassword !== body.confirmPassword) {
    ctx.addIssue({ code: 'custom', path: ['confirmPassword'], message: 'Passwords do not match.' });
  }
};

// --- R3 POST /auth/forgot-password ----------------------------------------------------------

export const forgotPasswordBodySchema = z
  .discriminatedUnion('method', [
    z.strictObject({ method: z.literal('email'), identifier: emailSchema }),
    z.strictObject({ method: z.literal('mobile'), identifier: mobileSchema }),
  ])
  .meta({ id: 'ForgotPasswordRequest' });

export type ForgotPasswordBody = z.infer<typeof forgotPasswordBodySchema>;

/** The same answer for every request, whether or not an account matched. */
export const forgotPasswordResultSchema = z
  .object({
    accepted: z.literal(true),
    method: z.enum(PASSWORD_RESET_METHODS),
    message: z.string(),
    /** Deployment-wide settings the next screen needs; nothing here depends on the account. */
    policy: z.object({
      linkTtlMinutes: z.int(),
      otpLength: z.int(),
      otpTtlSeconds: z.int(),
      resendCooldownSeconds: z.int(),
      maxResends: z.int(),
      password: z.object({
        minLength: z.int(),
        maxLength: z.int(),
        rules: z.array(z.string()),
      }),
    }),
  })
  .meta({ id: 'ForgotPasswordResult' });

export type ForgotPasswordResultDto = z.infer<typeof forgotPasswordResultSchema>;

// --- R4 POST /auth/reset-password -----------------------------------------------------------

export const resetPasswordBodySchema = z
  .discriminatedUnion('method', [
    z.strictObject({
      method: z.literal('email'),
      /** The token from the emailed link. */
      token: z.string().min(1).max(128),
      newPassword: newPasswordSchema,
      confirmPassword: z.string().max(PASSWORD_POLICY.maxLength),
    }),
    z.strictObject({
      method: z.literal('mobile'),
      /** The mobile number the code was requested for. */
      identifier: mobileSchema,
      otp: z.string().regex(/^\d{6,8}$/, { error: 'Enter the code from the SMS (digits only).' }),
      newPassword: newPasswordSchema,
      confirmPassword: z.string().max(PASSWORD_POLICY.maxLength),
    }),
  ])
  .superRefine(confirmMismatch)
  .meta({ id: 'ResetPasswordRequest' });

export type ResetPasswordBody = z.infer<typeof resetPasswordBodySchema>;

export const resetPasswordResultSchema = z
  .object({
    status: z.literal('PASSWORD_RESET'),
    /** The user is not signed in; every session was ended. */
    nextStep: z.literal('SIGN_IN'),
  })
  .meta({ id: 'ResetPasswordResult' });

// --- R5 PUT /auth/change-password -----------------------------------------------------------

export const changePasswordBodySchema = z
  .strictObject({
    currentPassword: z.string().min(1).max(PASSWORD_POLICY.maxLength),
    newPassword: newPasswordSchema,
    confirmPassword: z.string().max(PASSWORD_POLICY.maxLength),
  })
  .superRefine(confirmMismatch)
  .meta({ id: 'ChangePasswordRequest' });

export type ChangePasswordBody = z.infer<typeof changePasswordBodySchema>;

export const changePasswordResultSchema = z
  .object({
    status: z.literal('PASSWORD_CHANGED'),
    /** Sessions on other devices that were ended. */
    otherSessionsRevoked: z.int(),
    /**
     * CONTINUE: this session stays signed in with fresh tokens (new cookies are set).
     * SIGN_IN: the security policy ended this session too; its cookies are cleared and the
     * user signs in again with the new password (AUTH_PASSWORD_CHANGE_SIGN_OUT_CURRENT).
     */
    nextStep: z.enum(['CONTINUE', 'SIGN_IN']),
  })
  .meta({ id: 'ChangePasswordResult' });

export type ChangePasswordResultDto = z.infer<typeof changePasswordResultSchema>;
