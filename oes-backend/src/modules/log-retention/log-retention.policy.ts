/**
 * The housekeeping tables the retention job may delete from, and for how long they are kept
 * (docs/log-retention.md). It is an allow-list on purpose: audit events, payments, exam attempts,
 * answers, submissions, results, certificates and proctoring evidence are NEVER in it (audit and
 * proctoring have their own append-only protections and policies, and the queue monitor already
 * purges published outbox events, consumer de-duplication records and handled dead letters), and
 * no setting can add a table. No imports, so the environment schema can validate against it.
 */
export const RETENTION_TABLES = [
  'exam_submission_idempotency',
  'otp_verification_attempts',
  'auth_sessions',
  'login_events',
] as const;
export type RetentionTable = (typeof RETENTION_TABLES)[number];

/** Days a row is kept after the moment named in `RETENTION_RULES`. */
export const RETENTION_DEFAULT_DAYS: Readonly<Record<RetentionTable, number>> = {
  exam_submission_idempotency: 90,
  otp_verification_attempts: 90,
  auth_sessions: 365,
  login_events: 365,
};

/** An override cannot go below this, so a typo cannot wipe recent operational history. */
export const RETENTION_MIN_DAYS: Readonly<Record<RetentionTable, number>> = {
  exam_submission_idempotency: 14,
  otp_verification_attempts: 30,
  auth_sessions: 90,
  login_events: 90,
};

/**
 * What is deleted: rows whose `age` expression is older than the cutoff and that satisfy `where`.
 * The strings are constants of this file, never user input.
 */
export const RETENTION_RULES: Readonly<
  Record<RetentionTable, { readonly age: string; readonly where: string; readonly why: string }>
> = {
  exam_submission_idempotency: {
    age: 'created_at',
    where: 'true',
    why: 'Stored responses of keyed submit requests (the submission itself is kept)',
  },
  otp_verification_attempts: {
    age: 'attempted_at',
    where: 'true',
    why: 'One-time-code verification attempts (never the code)',
  },
  auth_sessions: {
    age: 'coalesce(revoked_at, expires_at)',
    where: 'coalesce(revoked_at, expires_at) is not null',
    why: 'Sessions that ended or expired long ago',
  },
  login_events: {
    age: 'created_at',
    where: 'true',
    why: 'Sign-in attempt log (security log, 12 months)',
  },
};
