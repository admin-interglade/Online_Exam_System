import { createHash, randomUUID } from 'node:crypto';

import type { Logger } from 'pino';

import { redactSensitive } from '../../common/security/redaction.js';
import type { TenantRef } from '../../common/security/tenant.js';
import { getRequestContext } from '../request-context.js';

import type { ACTOR_TYPES, AuditEvent, AuditOutcome } from './audit-event.js';

/**
 * Where audit events go. The foundation writes them to a dedicated `audit` log channel, which
 * the log platform must route to restricted, append-only storage (see docs/observability.md).
 * A future database sink writes to an `audit_events` table owned by the audit module, with
 * UPDATE/DELETE revoked from the application role.
 */
export interface AuditSink {
  write(event: AuditEvent): Promise<void>;
}

export interface AuditInput {
  readonly action: string;
  readonly outcome: AuditOutcome;
  readonly resource: { readonly type: string; readonly id?: string | null };
  /** Defaults to the request's principal, or `anonymous` outside an authenticated request. */
  readonly actor?: { readonly type: (typeof ACTOR_TYPES)[number]; readonly id?: string | null };
  readonly tenant?: TenantRef | null;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface Auditor {
  record(input: AuditInput): Promise<AuditEvent>;
}

function canonicalHash(event: Omit<AuditEvent, 'integrity'>, previousHash: string | null): string {
  return createHash('sha256')
    .update(JSON.stringify(event))
    .update('|')
    .update(previousHash ?? '')
    .digest('hex');
}

/** Builds complete events from the request context and hands them to the sink. */
export class AuditService implements Auditor {
  private previousHash: string | null = null;

  constructor(
    private readonly sink: AuditSink,
    private readonly enabled = true,
  ) {}

  /**
   * Records an event. Throws if the sink fails. For security-critical actions the caller
   * should let that fail the request (fail closed) rather than proceed unaudited.
   */
  async record(input: AuditInput): Promise<AuditEvent> {
    const context = getRequestContext();
    const principal = context?.principal ?? null;
    const tenant = input.tenant !== undefined ? input.tenant : (principal?.tenant ?? null);

    const body: Omit<AuditEvent, 'integrity'> = {
      id: randomUUID(),
      occurredAt: new Date().toISOString(),
      action: input.action,
      outcome: input.outcome,
      actor: {
        type: input.actor?.type ?? (principal ? 'user' : 'anonymous'),
        id: input.actor?.id ?? principal?.userId ?? null,
        sessionId: principal?.sessionId ?? null,
        ip: context?.ip ?? null,
        userAgent: context?.userAgent ?? null,
      },
      tenant: tenant
        ? { organizationId: tenant.organizationId, schoolId: tenant.schoolId ?? null }
        : null,
      resource: { type: input.resource.type, id: input.resource.id ?? null },
      correlationId: context?.correlationId ?? null,
      metadata: redactSensitive(input.metadata ?? {}) as Record<string, unknown>,
    };

    const hash = canonicalHash(body, this.previousHash);
    const event: AuditEvent = { ...body, integrity: { hash, previousHash: this.previousHash } };
    if (this.enabled) {
      await this.sink.write(event);
      this.previousHash = hash;
    }
    return event;
  }
}

/** Writes each event as one JSON line on the `audit` channel. */
export class LogAuditSink implements AuditSink {
  private readonly logger: Logger;

  constructor(logger: Logger) {
    this.logger = logger.child({ channel: 'audit' });
  }

  write(event: AuditEvent): Promise<void> {
    this.logger.info({ audit: event }, `audit ${event.action} ${event.outcome}`);
    return Promise.resolve();
  }
}

/** Test double that keeps events in memory. */
export class InMemoryAuditSink implements AuditSink {
  readonly events: AuditEvent[] = [];

  write(event: AuditEvent): Promise<void> {
    this.events.push(event);
    return Promise.resolve();
  }
}
