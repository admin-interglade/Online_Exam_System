import type { Kysely } from 'kysely';

import type { Database } from '../../database/schema.js';

import type { AuditEvent } from './audit-event.js';
import type { AuditSink } from './audit-service.js';

/** `audit_events` table (migration 202612020006). Append-only: a trigger rejects UPDATE/DELETE. */
export interface AuditEventsTable {
  id: string;
  occurred_at: Date;
  action: string;
  outcome: string;
  actor_type: string;
  actor_id: string | null;
  session_id: string | null;
  ip: string | null;
  user_agent: string | null;
  organization_id: string | null;
  school_id: string | null;
  resource_type: string;
  resource_id: string | null;
  correlation_id: string | null;
  /** Written as a JSON string; pg returns it parsed. */
  metadata: string;
  hash: string;
  previous_hash: string | null;
}

declare module '../../database/schema.js' {
  interface Database {
    audit_events: AuditEventsTable;
  }
}

const truncate = (value: string | null, max: number) =>
  value === null ? null : value.slice(0, max);

/** Maps an event to its row. Exported for unit tests. */
export function toAuditRow(event: AuditEvent): AuditEventsTable {
  return {
    id: event.id,
    occurred_at: new Date(event.occurredAt),
    action: event.action,
    outcome: event.outcome,
    actor_type: event.actor.type,
    actor_id: truncate(event.actor.id, 64),
    session_id: truncate(event.actor.sessionId, 64),
    ip: truncate(event.actor.ip, 64),
    user_agent: truncate(event.actor.userAgent, 512),
    organization_id: event.tenant?.organizationId ?? null,
    school_id: event.tenant?.schoolId ?? null,
    resource_type: event.resource.type,
    resource_id: truncate(event.resource.id, 100),
    correlation_id: truncate(event.correlationId, 128),
    metadata: JSON.stringify(event.metadata),
    hash: event.integrity.hash,
    previous_hash: event.integrity.previousHash,
  };
}

/**
 * Durable audit trail in PostgreSQL (`AUDIT_SINK=database`). Each event is inserted, then
 * forwarded to `next` (the log channel), so log-based alerting keeps working.
 */
export class DatabaseAuditSink implements AuditSink {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly next?: AuditSink,
  ) {}

  async write(event: AuditEvent): Promise<void> {
    await this.db.insertInto('audit_events').values(toAuditRow(event)).execute();
    await this.next?.write(event);
  }
}
