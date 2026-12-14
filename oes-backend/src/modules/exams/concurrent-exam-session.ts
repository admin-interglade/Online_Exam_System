import { sql } from 'kysely';
import { z } from 'zod';

import type { TenantSettingsProvider } from '../../config/settings.js';
import type { DbExecutor } from '../../database/transaction.js';
import {
  type ConcurrentSessionPolicy,
  DEFAULT_CONCURRENT_SESSION_POLICY,
  EXAM_CONCURRENT_SESSION_POLICY_SETTING,
} from '../system-settings/index.js';

/**
 * One active exam session per student (docs/exam-single-session-api.md). Shared by the sign-in
 * (auth module) and the exam runner so both apply the same policy and write the same incident.
 */

/** The browser's non-reversible device hash: SHA-256 as 64 hex characters. */
export const deviceFingerprintSchema = z
  .string()
  .regex(/^[a-fA-F0-9]{64}$/)
  .transform((value) => value.toLowerCase());

export const DEVICE_FINGERPRINT_HEADER = 'x-device-fingerprint';

/**
 * The fingerprint a request carries, or `null` when it sends none or a malformed one. It is an
 * advisory signal, so a bad value never fails a request.
 */
export function deviceFingerprintOf(
  headers: Record<string, string | string[] | undefined>,
): string | null {
  const raw = headers[DEVICE_FINGERPRINT_HEADER];
  const parsed = deviceFingerprintSchema.safeParse(Array.isArray(raw) ? raw[0] : raw);
  return parsed.success ? parsed.data : null;
}

/** Another sign-in counts as live when it was seen within this window (touch interval is 60 s). */
export const LIVE_SIGN_IN_MS = 180_000;

const INCIDENT_RETENTION_DAYS = 90;

export type ConcurrentSessionEventType =
  'CONCURRENT_SESSION_BLOCKED' | 'CONCURRENT_SESSION_TERMINATED';

export interface DeviceOrigin {
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly fingerprint: string | null;
}

/** The effective policy for an exam: organization setting, else the built-in default. */
export async function resolveConcurrentSessionPolicy(
  settings: TenantSettingsProvider,
  scope: { organizationId: string; schoolId: string | null },
): Promise<ConcurrentSessionPolicy> {
  const configured = await settings.get(
    scope,
    EXAM_CONCURRENT_SESSION_POLICY_SETTING.key,
    EXAM_CONCURRENT_SESSION_POLICY_SETTING.schema,
  );
  return configured ?? DEFAULT_CONCURRENT_SESSION_POLICY;
}

/** Stores the incident as a proctoring event with the origin of the second device. */
export async function recordConcurrentSessionEvent(
  db: DbExecutor,
  values: {
    organizationId: string;
    attemptId: string;
    type: ConcurrentSessionEventType;
    now: Date;
    origin: DeviceOrigin;
    sessionId: string | null;
    details: Record<string, string | number | boolean>;
  },
): Promise<void> {
  // A terminated session is a review flag; a blocked attempt to open the exam is a warning.
  const severity = values.type === 'CONCURRENT_SESSION_TERMINATED' ? 'CRITICAL' : 'WARNING';
  const retentionUntil = new Date(values.now.getTime() + INCIDENT_RETENTION_DAYS * 86_400_000);
  await sql`
    insert into proctoring_events
      (organization_id, attempt_id, event_type, severity, occurred_at, details, retention_until,
       session_id, ip, user_agent, device_fingerprint)
    values (${values.organizationId}, ${values.attemptId}, ${values.type}, ${severity},
            ${values.now}, ${JSON.stringify(values.details)}::jsonb, ${retentionUntil},
            ${values.sessionId}, ${values.origin.ip?.slice(0, 64) ?? null},
            ${values.origin.userAgent?.slice(0, 512) ?? null}, ${values.origin.fingerprint})
  `.execute(db);
}

export type SignInDecision =
  | { readonly kind: 'none' }
  | { readonly kind: 'blocked'; readonly attemptId: string }
  | { readonly kind: 'terminated'; readonly attemptId: string; readonly revokedSessions: number };

/**
 * A student signs in while an exam of theirs is running. Another live sign-in (a different
 * browser or device; the session this browser already holds is excluded) is a second session:
 * BLOCK_NEW refuses the newcomer, TERMINATE_PREVIOUS signs the others out and ends their exam
 * session. Both are stored as proctoring incidents. Run inside the sign-in transaction.
 */
export async function enforceSingleSessionOnSignIn(
  db: DbExecutor,
  input: {
    userId: string;
    now: Date;
    /** The sign-in this browser already holds (it is rotated, never a second device). */
    existingSessionId: string | null;
    origin: DeviceOrigin;
  },
): Promise<SignInDecision> {
  const attempt = await db
    .selectFrom('exam_attempts')
    .select(['id', 'organization_id', 'concurrent_session_policy', 'active_session_id'])
    .where('student_id', '=', input.userId)
    .where('status', '=', 'IN_PROGRESS')
    .where('expires_at', '>', input.now)
    .orderBy('expires_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (!attempt) return { kind: 'none' };

  const liveSince = new Date(input.now.getTime() - LIVE_SIGN_IN_MS);
  const others = await db
    .selectFrom('auth_sessions')
    .select(['id', 'device_fingerprint'])
    .where('user_id', '=', input.userId)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', input.now)
    .where('last_seen_at', '>=', liveSince)
    .$if(input.existingSessionId !== null, (query) =>
      query.where('id', '!=', input.existingSessionId as string),
    )
    .execute();
  if (others.length === 0) return { kind: 'none' };

  const policy: ConcurrentSessionPolicy =
    attempt.concurrent_session_policy === 'TERMINATE_PREVIOUS'
      ? 'TERMINATE_PREVIOUS'
      : DEFAULT_CONCURRENT_SESSION_POLICY;
  const sameDevice =
    input.origin.fingerprint !== null &&
    others.some((other) => other.device_fingerprint === input.origin.fingerprint);
  const details = {
    policy,
    source: 'SIGN_IN',
    otherSessions: others.length,
    sameFingerprint: sameDevice,
  };

  if (policy === 'BLOCK_NEW') {
    await recordConcurrentSessionEvent(db, {
      organizationId: attempt.organization_id,
      attemptId: attempt.id,
      type: 'CONCURRENT_SESSION_BLOCKED',
      now: input.now,
      origin: input.origin,
      sessionId: null,
      details,
    });
    return { kind: 'blocked', attemptId: attempt.id };
  }

  const revoked = await db
    .updateTable('auth_sessions')
    .set({ revoked_at: input.now, revoked_reason: 'EXAM_SESSION_REPLACED' })
    .where(
      'id',
      'in',
      others.map((other) => other.id),
    )
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  await sql`
    update exam_attempt_sessions set status = 'REPLACED', ended_at = ${input.now}
    where attempt_id = ${attempt.id} and status = 'ACTIVE'
  `.execute(db);
  await recordConcurrentSessionEvent(db, {
    organizationId: attempt.organization_id,
    attemptId: attempt.id,
    type: 'CONCURRENT_SESSION_TERMINATED',
    now: input.now,
    origin: input.origin,
    sessionId: attempt.active_session_id,
    details,
  });
  return {
    kind: 'terminated',
    attemptId: attempt.id,
    revokedSessions: Number(revoked.numUpdatedRows),
  };
}
