import { z } from 'zod';

import { ROLES } from '../../common/constants/roles.js';
import { PASSWORD_POLICY } from '../../common/security/password.js';
import { text } from '../../common/validation/schemas.js';

import { ACCOUNT_STATUSES } from './registration.rules.js';

/**
 * API contract for login, current user and logout (OES-35: R2, R7, R6).
 * `strictObject` rejects any extra field, so a client cannot submit a role or permissions.
 */
export const loginBodySchema = z
  .strictObject({
    /** Email address, mobile number or username. Trimmed and normalized on the server. */
    identifier: text(254),
    /** Never trimmed or altered. */
    password: z.string().min(1).max(PASSWORD_POLICY.maxLength),
    rememberMe: z.boolean().default(false),
  })
  .meta({ id: 'LoginRequest' });

export type LoginBody = z.infer<typeof loginBodySchema>;

const roleSchema = z.enum(Object.values(ROLES));

export const authUserSchema = z
  .object({
    id: z.uuid(),
    displayName: z.string(),
    username: z.string().nullable(),
    /** Server-assigned roles. */
    roles: z.array(roleSchema),
    /** Permission codes granted through the roles. */
    permissions: z.array(z.string()),
    status: z.enum(ACCOUNT_STATUSES),
    emailVerified: z.boolean(),
    mobileVerified: z.boolean(),
    organizationId: z.uuid(),
    schoolId: z.uuid().nullable(),
  })
  .meta({ id: 'AuthUser' });

export const authSessionPolicySchema = z
  .object({
    rememberMe: z.boolean(),
    /** When the session ends if nothing else happens (idle or absolute expiry, or exam hold). */
    expiresAt: z.iso.datetime(),
    /** Absolute end of the session, whatever the activity. */
    absoluteExpiresAt: z.iso.datetime(),
    /** Inactivity after which the server ends the session. */
    idleTimeoutSeconds: z.int().min(0),
    /** How long before the idle timeout the app warns; 0 = no warning. */
    idleWarningSeconds: z.int().min(0),
    /**
     * True for Portal, School and Organization Admin sessions: the app tracks activity and
     * warns before the idle timeout. The server enforces the timeout either way.
     */
    idleTimeoutEnforced: z.boolean(),
    /** An exam attempt in progress keeps the session valid until the exam's deadline. */
    examInProgress: z.boolean(),
  })
  .meta({ id: 'AuthSessionPolicy' });

export type AuthSessionPolicyDto = z.infer<typeof authSessionPolicySchema>;

export const authSessionSchema = z
  .object({
    user: authUserSchema,
    /** Which dashboard to open (decided by the server from the roles). */
    dashboard: roleSchema,
    /**
     * Session facts for the app (ADR 0007). No token or session identifier is ever returned:
     * both tokens travel only in HttpOnly cookies.
     */
    session: authSessionPolicySchema,
  })
  .meta({ id: 'AuthSession' });

export type AuthSessionDto = z.infer<typeof authSessionSchema>;
export type AuthUserDto = z.infer<typeof authUserSchema>;
