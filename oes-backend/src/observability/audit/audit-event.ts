import { z } from 'zod';

/**
 * Audit event schema. Audit records answer "who did what, to which resource, when, and did
 * it succeed?" for security-relevant and business-significant actions. They are not debug
 * logs: keep them small, structured and free of personal data beyond identifiers.
 *
 * Action naming: `<module>.<entity>.<verb>` in past tense, lower case,
 * e.g. `auth.session.created`, `exams.paper.published`, `results.score.overridden`.
 */
export const AUDIT_OUTCOMES = ['success', 'failure', 'denied'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const ACTOR_TYPES = ['user', 'system', 'integration', 'anonymous'] as const;

export const auditEventSchema = z.object({
  id: z.uuid(),
  occurredAt: z.iso.datetime(),
  action: z.string().regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/),
  outcome: z.enum(AUDIT_OUTCOMES),
  actor: z.object({
    type: z.enum(ACTOR_TYPES),
    id: z.string().nullable(),
    sessionId: z.string().nullable(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
  }),
  tenant: z.object({ organizationId: z.string(), schoolId: z.string().nullable() }).nullable(),
  resource: z.object({ type: z.string().min(1), id: z.string().nullable() }),
  correlationId: z.string().nullable(),
  /** Small, non-sensitive context (changed field names, reason codes). Values are redacted. */
  metadata: z.record(z.string(), z.unknown()),
  /** Tamper-evidence: SHA-256 over the event and the previous event's hash. */
  integrity: z.object({ hash: z.string(), previousHash: z.string().nullable() }),
});

export type AuditEvent = z.infer<typeof auditEventSchema>;
