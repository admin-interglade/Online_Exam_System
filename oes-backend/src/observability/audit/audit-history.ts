import { type Kysely, sql } from 'kysely';

import type { Database } from '../../database/schema.js';

/**
 * Reads the audit trail of one record for an administration screen (ADR 0009). Only works with
 * `AUDIT_SINK=database` (uses `ix_audit_events_resource`); with the log sink there is nothing to read and callers report the
 * history as unavailable. Only allow-listed metadata keys leave this function.
 */
export interface AuditHistoryQuery {
  /** Events of other organizations are never returned. Events without a tenant are. */
  readonly organizationId: string;
  readonly resourceType: string;
  readonly resourceId: string;
  /** Metadata keys that may be shown. */
  readonly detailKeys: readonly string[];
  readonly limit: number;
}

export interface AuditHistoryEntry {
  readonly id: string;
  readonly occurredAt: string;
  readonly action: string;
  readonly outcome: string;
  readonly actor: {
    readonly type: string;
    readonly id: string | null;
    readonly name: string | null;
  };
  readonly details: Record<string, unknown>;
}

interface Row {
  id: string;
  occurred_at: Date;
  action: string;
  outcome: string;
  actor_type: string;
  actor_id: string | null;
  actor_name: string | null;
  metadata: Record<string, unknown> | null;
}

export async function readAuditHistory(
  db: Kysely<Database>,
  query: AuditHistoryQuery,
): Promise<AuditHistoryEntry[]> {
  const { rows } = await sql<Row>`
    select e.id, e.occurred_at, e.action, e.outcome, e.actor_type, e.actor_id, e.metadata,
      coalesce(u.display_name, sp.full_name) as actor_name
    from audit_events e
    left join users u on e.actor_type = 'user' and u.id::text = e.actor_id
    left join student_profiles sp on sp.user_id = u.id
    where (e.organization_id = ${query.organizationId} or e.organization_id is null)
      and e.resource_type = ${query.resourceType}
      and e.resource_id = ${query.resourceId}
    order by e.occurred_at desc, e.id
    limit ${query.limit}
  `.execute(db);
  const allowed = new Set(query.detailKeys);
  return rows.map((row) => ({
    id: row.id,
    occurredAt: row.occurred_at.toISOString(),
    action: row.action,
    outcome: row.outcome,
    actor: { type: row.actor_type, id: row.actor_id, name: row.actor_name },
    details: Object.fromEntries(
      Object.entries(row.metadata ?? {}).filter(([key]) => allowed.has(key)),
    ),
  }));
}
