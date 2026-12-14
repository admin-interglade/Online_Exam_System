import type { AppDependencies } from '../../app.js';
import { AppError } from '../../common/errors/app-error.js';
import {
  buildPageMeta,
  type PaginationQuery,
  toLimitOffset,
} from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { withTransaction } from '../../database/transaction.js';
import { M } from '../../observability/metric-names.js';

import {
  ALERT_DEFINITIONS,
  defaultProfileRows,
  definitionOf,
  RUNBOOKS,
  severityFor,
} from './operations.defaults.js';
import {
  type AlertFilters,
  type AlertRow,
  type EventRow,
  type IncidentFilters,
  type IncidentRow,
  type MaintenanceRow,
  OperationsRepository,
} from './operations.repository.js';
import {
  incidentNumber,
  isReopen,
  type NormalizedAlert,
  normalizeWebhook,
  transitionAllowed,
} from './operations.rules.js';
import {
  type LifecycleStatus,
  type ProfileLevel,
  type ProfileMode,
  SEVERITIES,
  type Severity,
} from './operations.tables.js';

const iso = (date: Date | null): string | null => (date ? date.toISOString() : null);
const RANGE_MS = { '1h': 3_600_000, '6h': 21_600_000, '24h': 86_400_000, '7d': 604_800_000 };

/** The runbook an alert points to: the name in its runbook link, else the alert key's default. */
export function runbookOf(
  labels: Readonly<Record<string, string>>,
  links: Readonly<Record<string, string>>,
): { name: string; path: string } | null {
  const fromLink = (links.runbook_url ?? '').split('?')[0]?.split('/').pop()?.replace(/\.md$/, '');
  const known = (name: string | undefined): name is (typeof RUNBOOKS)[number] =>
    name !== undefined && (RUNBOOKS as readonly string[]).includes(name);
  const name = known(fromLink) ? fromLink : definitionOf(labels.alert_key ?? '')?.runbook;
  return name ? { name, path: `docs/runbooks/${name}.md` } : null;
}

function mapLinks(links: Readonly<Record<string, string>>) {
  return {
    dashboardUrl: links.dashboard_url ?? null,
    logsUrl: links.logs_url ?? null,
    traceUrl: links.trace_url ?? null,
    errorUrl: links.error_url ?? null,
    runbookUrl: links.runbook_url ?? null,
  };
}

export function mapAlert(row: AlertRow) {
  const labels = row.labels;
  return {
    id: row.id,
    alertname: row.alertname,
    title: definitionOf(labels.alert_key ?? '')?.title ?? row.alertname,
    severity: row.severity,
    status: row.status,
    service: row.service,
    environment: row.environment,
    route: row.route,
    summary: row.summary,
    description: row.description,
    currentValue: row.current_value,
    threshold: row.threshold,
    labels,
    links: mapLinks(row.links),
    runbook: runbookOf(labels, row.links),
    startedAt: row.started_at.toISOString(),
    detectedAt: row.detected_at.toISOString(),
    lastSeenAt: row.last_seen_at.toISOString(),
    acknowledgedAt: iso(row.acknowledged_at),
    acknowledgedBy: row.acknowledged_by,
    resolvedAt: iso(row.resolved_at),
    occurrenceCount: row.occurrence_count,
    escalationLevel: row.escalation_level,
    incidentId: row.incident_id,
    incidentNumber: row.incident_number,
  };
}

const mapEvent = (event: EventRow) => ({
  eventType: event.event_type,
  fromStatus: event.from_status,
  toStatus: event.to_status,
  note: event.note,
  actorUserId: event.actor_user_id,
  occurredAt: event.occurred_at.toISOString(),
});

export function mapIncident(row: IncidentRow) {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    severity: row.severity,
    status: row.status,
    startedAt: row.started_at.toISOString(),
    detectedAt: row.detected_at.toISOString(),
    acknowledgedAt: iso(row.acknowledged_at),
    mitigatedAt: iso(row.mitigated_at),
    resolvedAt: iso(row.resolved_at),
    affectedService: row.affected_service,
    affectedFunctionality: row.affected_functionality,
    environment: row.environment,
    ownerUserId: row.owner_user_id,
    ownerEmail: row.owner_email,
    rootCause: row.root_cause,
    resolutionNotes: row.resolution_notes,
    followUpActions: row.follow_up_actions,
    jiraKey: row.jira_key,
    runbook: row.runbook,
    pagerdutyUrl: row.pagerduty_url,
    alertCount: row.alert_count,
  };
}

export function maintenancePhase(row: MaintenanceRow, now: Date) {
  if (row.status === 'CANCELLED') return 'CANCELLED' as const;
  if (now < row.starts_at) return 'UPCOMING' as const;
  if (now < row.ends_at) return 'ACTIVE' as const;
  return 'ENDED' as const;
}

export function mapMaintenance(row: MaintenanceRow, now = new Date()) {
  return {
    id: row.id,
    title: row.title,
    scope: row.scope,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    suppress: row.suppress,
    status: row.status,
    phase: maintenancePhase(row, now),
    notifiedAt: iso(row.notified_at),
    createdBy: row.created_by,
  };
}

export interface WebhookResult {
  received: number;
  firing: number;
  resolved: number;
  skipped: number;
  incidentsCreated: number;
}

const fail = (field: string, issue: string) =>
  new AppError('VALIDATION_FAILED', { details: [{ field, issue }] });

/**
 * Alerts, incidents, maintenance windows and thresholds (docs/alerting-operations-api.md). The
 * Alertmanager webhook records what the monitoring platform reports; nothing here pages anyone
 * (PagerDuty does) and nothing here is on the path of an exam request.
 */
export class OperationsService {
  private profilesEnsured = false;

  constructor(
    private readonly deps: AppDependencies,
    private readonly repo = new OperationsRepository(),
    private readonly windowActive: () => Promise<boolean> = () => Promise.resolve(false),
  ) {}

  private get db() {
    return this.deps.db;
  }

  private async audit(
    action: string,
    resource: { type: string; id: string | null },
    metadata: Record<string, unknown>,
    system = false,
  ): Promise<void> {
    await this.deps.audit.record({
      action,
      outcome: 'success',
      resource,
      metadata,
      ...(system ? { actor: { type: 'system' as const, id: null } } : {}),
    });
  }

  // --- webhook ---------------------------------------------------------------------------------------

  /** Records a delivery: firing alerts are upserted by fingerprint, resolved ones close the alert. */
  async ingestWebhook(body: unknown): Promise<WebhookResult> {
    const { alerts, skipped } = normalizeWebhook(body);
    const result: WebhookResult = {
      received: alerts.length + skipped,
      firing: 0,
      resolved: 0,
      skipped,
      incidentsCreated: 0,
    };
    for (const alert of alerts) {
      if (alert.status === 'firing') {
        result.firing += 1;
        if (await this.recordFiring(alert)) result.incidentsCreated += 1;
      } else {
        result.resolved += 1;
        await this.recordResolved(alert);
      }
    }
    return result;
  }

  /** True when a new incident was created for the alert. */
  private async recordFiring(alert: NormalizedAlert): Promise<boolean> {
    return withTransaction(this.db, async (trx) => {
      const existing = await this.repo.findOpenAlertByFingerprint(trx, alert.fingerprint);
      if (existing) {
        await this.repo.touchAlert(trx, existing.id, alert);
        if (alert.escalationLevel > existing.escalation_level) {
          await this.repo.appendAlertEvent(trx, {
            alertId: existing.id,
            type: 'ESCALATED',
            note: `Escalation level ${String(alert.escalationLevel)}`,
          });
        }
        return false;
      }
      const id = await this.repo.insertAlert(trx, alert);
      if (!id) {
        // A concurrent delivery of the same alert inserted it first: count this one as a re-delivery.
        const raced = await this.repo.findOpenAlertByFingerprint(trx, alert.fingerprint);
        if (raced) await this.repo.touchAlert(trx, raced.id, alert);
        return false;
      }
      await this.repo.appendAlertEvent(trx, {
        alertId: id,
        type: 'TRIGGERED',
        to: 'TRIGGERED',
        note: alert.summary,
      });
      const urgent = alert.severity === 'P0' || alert.severity === 'P1';
      if (!urgent || !this.deps.config.operations.autoIncidents) return false;
      return this.attachIncident(trx, id, alert);
    });
  }

  private async attachIncident(
    trx: Parameters<Parameters<typeof withTransaction>[1]>[0],
    alertId: string,
    alert: NormalizedAlert,
  ): Promise<boolean> {
    const joined = await this.repo.findOpenIncidentFor(
      trx,
      alert.alertname,
      alert.service,
      alert.environment,
    );
    if (joined) {
      await this.repo.linkAlertToIncident(trx, alertId, joined);
      await this.repo.appendIncidentEvent(trx, {
        incidentId: joined,
        type: 'ALERT_LINKED',
        note: `${alert.alertname} fired again`,
      });
      return false;
    }
    const sequence = await this.repo.nextIncidentSequence(trx);
    const incidentId = await this.repo.insertIncident(trx, {
      number: incidentNumber(new Date().getUTCFullYear(), sequence),
      title: alert.summary.slice(0, 200),
      severity: alert.severity,
      startedAt: alert.startsAt,
      detectedAt: new Date(),
      affectedService: alert.service,
      affectedFunctionality: alert.route,
      environment: alert.environment,
      ownerUserId: null,
      jiraKey: null,
      runbook: runbookOf(alert.labels, alert.links)?.name ?? null,
      pagerdutyUrl: alert.pagerdutyUrl,
      createdBy: null,
    });
    await this.repo.linkAlertToIncident(trx, alertId, incidentId);
    await this.repo.appendIncidentEvent(trx, {
      incidentId,
      type: 'CREATED',
      to: 'TRIGGERED',
      note: `Created from alert ${alert.alertname}`,
    });
    await this.repo.appendAlertEvent(trx, {
      alertId,
      type: 'INCIDENT_LINKED',
      note: 'Incident created automatically',
    });
    return true;
  }

  private async recordResolved(alert: NormalizedAlert): Promise<void> {
    await withTransaction(this.db, async (trx) => {
      const existing = await this.repo.findOpenAlertByFingerprint(trx, alert.fingerprint);
      if (!existing) return;
      await this.repo.setAlertStatus(
        trx,
        existing.id,
        'RESOLVED',
        null,
        alert.endsAt ?? new Date(),
      );
      await this.repo.appendAlertEvent(trx, {
        alertId: existing.id,
        type: 'RESOLVED',
        from: existing.status,
        to: 'RESOLVED',
        note: 'Cleared by the monitoring platform',
      });
      if (existing.incident_id) {
        await this.repo.appendIncidentEvent(trx, {
          incidentId: existing.incident_id,
          type: 'ALERT_CLEARED',
          note: `${existing.alertname} cleared`,
        });
      }
    });
  }

  // --- alerts ---------------------------------------------------------------------------------------------

  async alertSummary(query: { environment?: string | undefined; range: keyof typeof RANGE_MS }) {
    const now = new Date();
    const counts = await this.repo.alertCounts(this.db, {
      since: new Date(now.getTime() - RANGE_MS[query.range]),
      environment: query.environment,
    });
    const bySeverity = { P0: 0, P1: 0, P2: 0, P3: 0 };
    for (const row of counts.bySeverity) bySeverity[row.severity] = row.count;
    const byStatus = { TRIGGERED: 0, ACKNOWLEDGED: 0, INVESTIGATING: 0, MITIGATED: 0, RESOLVED: 0 };
    for (const row of counts.byStatus) byStatus[row.status] = row.count;
    return {
      active: counts.active,
      bySeverity,
      byStatus,
      byService: counts.byService,
      openIncidents: await this.repo.openIncidentCount(this.db),
      range: query.range,
      asOf: now.toISOString(),
    };
  }

  async listAlerts(query: PaginationQuery & AlertFiltersInput) {
    const filters: AlertFilters = {
      status: query.status,
      state: query.state,
      severity: query.severity,
      service: query.service,
      environment: query.environment,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    };
    const { rows, total } = await this.repo.listAlerts(this.db, filters, toLimitOffset(query));
    return { items: rows.map(mapAlert), pagination: buildPageMeta(query, total) };
  }

  async getAlert(id: string) {
    const row = await this.repo.getAlert(this.db, id);
    if (!row) throw new AppError('NOT_FOUND');
    const [events, incident] = await Promise.all([
      this.repo.alertEvents(this.db, id),
      row.incident_id ? this.repo.getIncident(this.db, row.incident_id) : Promise.resolve(null),
    ]);
    return {
      ...mapAlert(row),
      events: events.map(mapEvent),
      incident: incident
        ? {
            id: incident.id,
            number: incident.number,
            title: incident.title,
            severity: incident.severity,
            status: incident.status,
          }
        : null,
    };
  }

  /** Moves an alert along its lifecycle (a repeat of the current status is a no-op). */
  async setAlertStatus(
    principal: Principal,
    id: string,
    status: LifecycleStatus,
    note: string | undefined,
  ) {
    await withTransaction(this.db, async (trx) => {
      const row = await this.repo.getAlert(trx, id, true);
      if (!row) throw new AppError('NOT_FOUND');
      if (row.status === status) return;
      if (!transitionAllowed(row.status, status, 'alert')) {
        throw new AppError('INVALID_STATUS_TRANSITION');
      }
      await this.repo.setAlertStatus(trx, id, status, principal.userId, new Date());
      await this.repo.appendAlertEvent(trx, {
        alertId: id,
        type: status === 'ACKNOWLEDGED' ? 'ACKNOWLEDGED' : 'STATUS_CHANGED',
        from: row.status,
        to: status,
        note: note ?? null,
        actorId: principal.userId,
      });
      await this.audit(
        status === 'ACKNOWLEDGED'
          ? 'operations.alert.acknowledged'
          : 'operations.alert.status-changed',
        { type: 'alert', id },
        { from: row.status, to: status, severity: row.severity, alertname: row.alertname },
      );
    });
    return this.getAlert(id);
  }

  // --- incidents --------------------------------------------------------------------------------------------

  async listIncidents(query: PaginationQuery & IncidentFilters) {
    const { rows, total } = await this.repo.listIncidents(
      this.db,
      {
        status: query.status,
        state: query.state,
        severity: query.severity,
        ownerUserId: query.ownerUserId,
        service: query.service,
      },
      toLimitOffset(query),
    );
    return { items: rows.map(mapIncident), pagination: buildPageMeta(query, total) };
  }

  async getIncident(id: string) {
    const row = await this.repo.getIncident(this.db, id);
    if (!row) throw new AppError('NOT_FOUND');
    const [events, alerts] = await Promise.all([
      this.repo.incidentEvents(this.db, id),
      this.repo.alertsOfIncident(this.db, id),
    ]);
    return {
      ...mapIncident(row),
      events: events.map(mapEvent),
      alerts: alerts.map((alert) => ({
        id: alert.id,
        alertname: alert.alertname,
        severity: alert.severity,
        status: alert.status,
        detectedAt: alert.detected_at.toISOString(),
      })),
    };
  }

  private async assertOperator(userId: string): Promise<void> {
    const operators = await this.repo.operators(this.db);
    if (!operators.some((operator) => operator.id === userId)) {
      throw fail('ownerUserId', 'The owner must be an active administrator.');
    }
  }

  async createIncident(principal: Principal, input: CreateIncidentInput) {
    if (input.ownerUserId) await this.assertOperator(input.ownerUserId);
    const id = await withTransaction(this.db, async (trx) => {
      let alert: AlertRow | null = null;
      if (input.alertId) {
        alert = await this.repo.getAlert(trx, input.alertId, true);
        if (!alert) throw new AppError('NOT_FOUND');
        if (alert.incident_id) {
          throw new AppError('CONFLICT', {
            details: [{ field: 'alertId', issue: 'The alert already belongs to an incident.' }],
          });
        }
      }
      const sequence = await this.repo.nextIncidentSequence(trx);
      const now = new Date();
      const incidentId = await this.repo.insertIncident(trx, {
        number: incidentNumber(now.getUTCFullYear(), sequence),
        title: input.title,
        severity: input.severity,
        startedAt: alert?.started_at ?? now,
        detectedAt: alert?.detected_at ?? now,
        affectedService: input.affectedService ?? alert?.service ?? null,
        affectedFunctionality: input.affectedFunctionality ?? alert?.route ?? null,
        environment: input.environment ?? alert?.environment ?? null,
        ownerUserId: input.ownerUserId ?? null,
        jiraKey: input.jiraKey ?? null,
        runbook:
          input.runbook ?? (alert ? (runbookOf(alert.labels, alert.links)?.name ?? null) : null),
        pagerdutyUrl: null,
        createdBy: principal.userId,
      });
      await this.repo.appendIncidentEvent(trx, {
        incidentId,
        type: 'CREATED',
        to: 'TRIGGERED',
        note: alert ? `Created from alert ${alert.alertname}` : 'Created manually',
        actorId: principal.userId,
      });
      if (alert) {
        await this.repo.linkAlertToIncident(trx, alert.id, incidentId);
        await this.repo.appendAlertEvent(trx, {
          alertId: alert.id,
          type: 'INCIDENT_LINKED',
          actorId: principal.userId,
        });
      }
      await this.audit(
        'operations.incident.created',
        { type: 'incident', id: incidentId },
        {
          severity: input.severity,
          fromAlert: alert !== null,
        },
      );
      return incidentId;
    });
    return this.getIncident(id);
  }

  async updateIncident(principal: Principal, id: string, patch: UpdateIncidentInput) {
    if (patch.ownerUserId) await this.assertOperator(patch.ownerUserId);
    await withTransaction(this.db, async (trx) => {
      const row = await this.repo.getIncident(trx, id, true);
      if (!row) throw new AppError('NOT_FOUND');
      const changes: Parameters<OperationsRepository['updateIncident']>[2] = {};
      const now = new Date();
      const events: { type: string; from?: string; to?: string; note?: string | null }[] = [];

      if (patch.status && patch.status !== row.status) {
        if (!transitionAllowed(row.status, patch.status, 'incident')) {
          throw new AppError('INVALID_STATUS_TRANSITION');
        }
        if (isReopen(row.status, patch.status) && !patch.note) {
          throw fail('note', 'A note is required to reopen a resolved incident.');
        }
        changes.status = patch.status;
        const rank = (status: LifecycleStatus) =>
          ['TRIGGERED', 'ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATED', 'RESOLVED'].indexOf(status);
        if (rank(patch.status) >= 1 && !row.acknowledged_at) changes.acknowledged_at = now;
        if (rank(patch.status) >= 3 && !row.mitigated_at) changes.mitigated_at = now;
        if (patch.status === 'RESOLVED') changes.resolved_at = now;
        if (isReopen(row.status, patch.status)) changes.resolved_at = null;
        events.push({
          type: isReopen(row.status, patch.status) ? 'REOPENED' : 'STATUS_CHANGED',
          from: row.status,
          to: patch.status,
          note: patch.note ?? null,
        });
      }
      if (patch.ownerUserId !== undefined && patch.ownerUserId !== row.owner_user_id) {
        changes.owner_user_id = patch.ownerUserId;
        events.push({
          type: 'OWNER_CHANGED',
          note: patch.ownerUserId ? 'Owner assigned' : 'Owner removed',
        });
      }
      if (patch.rootCause !== undefined) changes.root_cause = patch.rootCause;
      if (patch.resolutionNotes !== undefined) changes.resolution_notes = patch.resolutionNotes;
      if (patch.followUpActions !== undefined) {
        changes.follow_up_actions = JSON.stringify(patch.followUpActions);
      }
      if (patch.affectedFunctionality !== undefined) {
        changes.affected_functionality = patch.affectedFunctionality;
      }
      if (patch.jiraKey !== undefined) changes.jira_key = patch.jiraKey;
      if (patch.runbook !== undefined) changes.runbook = patch.runbook;
      if (patch.rootCause !== undefined || patch.resolutionNotes !== undefined) {
        events.push({ type: 'POST_INCIDENT_UPDATED' });
      }
      await this.repo.updateIncident(trx, id, changes);
      for (const event of events) {
        await this.repo.appendIncidentEvent(trx, {
          incidentId: id,
          ...event,
          actorId: principal.userId,
        });
      }
      if (patch.status === 'ACKNOWLEDGED') {
        // Acknowledging the incident acknowledges its open, untouched alerts too.
        const alerts = await this.repo.alertsOfIncident(trx, id);
        for (const alert of alerts) {
          if (alert.status !== 'TRIGGERED') continue;
          await this.repo.setAlertStatus(trx, alert.id, 'ACKNOWLEDGED', principal.userId, now);
          await this.repo.appendAlertEvent(trx, {
            alertId: alert.id,
            type: 'ACKNOWLEDGED',
            from: 'TRIGGERED',
            to: 'ACKNOWLEDGED',
            note: 'With the incident',
            actorId: principal.userId,
          });
        }
      }
      await this.audit(
        'operations.incident.updated',
        { type: 'incident', id },
        {
          from: row.status,
          to: patch.status ?? row.status,
          fields: Object.keys(changes),
        },
      );
    });
    return this.getIncident(id);
  }

  async addIncidentNote(principal: Principal, id: string, note: string) {
    const row = await this.repo.getIncident(this.db, id);
    if (!row) throw new AppError('NOT_FOUND');
    await this.repo.appendIncidentEvent(this.db, {
      incidentId: id,
      type: 'NOTE',
      note,
      actorId: principal.userId,
    });
    await this.audit('operations.incident.note-added', { type: 'incident', id }, {});
    return this.getIncident(id);
  }

  async operators() {
    return this.repo.operators(this.db);
  }

  // --- maintenance ---------------------------------------------------------------------------------------------

  async listMaintenance() {
    const now = new Date();
    return (await this.repo.listMaintenance(this.db)).map((row) => mapMaintenance(row, now));
  }

  private validateWindow(startsAt: Date, endsAt: Date, now: Date): void {
    if (endsAt <= startsAt)
      throw new AppError('MAINTENANCE_WINDOW_INVALID', {
        details: [{ field: 'endsAt', issue: 'The end must be after the start.' }],
      });
    if (endsAt.getTime() - startsAt.getTime() > 30 * 86_400_000) {
      throw new AppError('MAINTENANCE_WINDOW_INVALID', {
        details: [{ field: 'endsAt', issue: 'A maintenance window lasts at most 30 days.' }],
      });
    }
    if (endsAt <= now) {
      throw new AppError('MAINTENANCE_WINDOW_INVALID', {
        details: [{ field: 'endsAt', issue: 'The window has already ended.' }],
      });
    }
  }

  async createMaintenance(principal: Principal, input: MaintenanceInput) {
    const now = new Date();
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    this.validateWindow(startsAt, endsAt, now);
    const id = await this.repo.insertMaintenance(this.db, {
      title: input.title,
      scope: input.scope,
      startsAt,
      endsAt,
      suppress: input.suppress,
      createdBy: principal.userId,
    });
    // The pre-maintenance notice goes through the MaintenanceStartingSoon alert rule (a gauge of
    // the seconds until the window starts), so the on-call team hears about it on their usual channel.
    await this.audit(
      'operations.maintenance.created',
      { type: 'maintenance', id },
      {
        scope: input.scope,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
      },
    );
    const row = await this.repo.getMaintenance(this.db, id);
    if (!row) throw new AppError('NOT_FOUND');
    return mapMaintenance(row);
  }

  async updateMaintenance(id: string, patch: MaintenancePatch) {
    const row = await this.repo.getMaintenance(this.db, id);
    if (!row) throw new AppError('NOT_FOUND');
    const startsAt = patch.startsAt ? new Date(patch.startsAt) : row.starts_at;
    const endsAt = patch.endsAt ? new Date(patch.endsAt) : row.ends_at;
    if (patch.startsAt || patch.endsAt) this.validateWindow(startsAt, endsAt, new Date());
    await this.repo.updateMaintenance(this.db, id, {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.scope !== undefined ? { scope: patch.scope } : {}),
      ...(patch.startsAt !== undefined ? { starts_at: startsAt } : {}),
      ...(patch.endsAt !== undefined ? { ends_at: endsAt } : {}),
      ...(patch.suppress !== undefined ? { suppress: JSON.stringify(patch.suppress) } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
    });
    await this.audit(
      'operations.maintenance.updated',
      { type: 'maintenance', id },
      {
        status: patch.status ?? row.status,
      },
    );
    const next = await this.repo.getMaintenance(this.db, id);
    if (!next) throw new AppError('NOT_FOUND');
    return mapMaintenance(next);
  }

  async deleteMaintenance(id: string): Promise<void> {
    const row = await this.repo.getMaintenance(this.db, id);
    if (!row) throw new AppError('NOT_FOUND');
    if (maintenancePhase(row, new Date()) === 'ACTIVE') {
      throw new AppError('MAINTENANCE_WINDOW_INVALID', {
        details: [{ field: 'id', issue: 'Cancel an active window instead of deleting it.' }],
      });
    }
    await this.repo.deleteMaintenance(this.db, id);
    await this.audit('operations.maintenance.deleted', { type: 'maintenance', id }, {});
  }

  // --- alert profiles -------------------------------------------------------------------------------------------

  async ensureProfiles(): Promise<void> {
    if (this.profilesEnsured) return;
    await this.repo.insertMissingProfiles(this.db, defaultProfileRows());
    this.profilesEnsured = true;
  }

  async getProfiles() {
    await this.ensureProfiles();
    const rows = await this.repo.listProfiles(this.db);
    return {
      items: ALERT_DEFINITIONS.map((definition) => ({
        alertKey: definition.key,
        title: definition.title,
        category: definition.category,
        unit: definition.unit,
        direction: definition.direction,
        examRelated: definition.examRelated,
        runbook: definition.runbook,
        rows: rows
          .filter((row) => row.alert_key === definition.key)
          .map((row) => ({
            mode: row.mode,
            level: row.level,
            threshold: row.threshold,
            forSeconds: row.for_seconds,
            severity: row.severity,
            enabled: row.enabled,
          })),
      })),
      examWindowActive: await this.windowActive(),
    };
  }

  /** Validates that the thresholds of a mode stay ordered (rising for `above`, falling for `below`). */
  async updateProfiles(principal: Principal, items: ProfileUpdate[]) {
    await this.ensureProfiles();
    const current = await this.repo.listProfiles(this.db);
    const merged = new Map<string, number>();
    for (const row of current)
      merged.set(`${row.alert_key}|${row.mode}|${row.level}`, row.threshold);
    for (const item of items)
      merged.set(`${item.alertKey}|${item.mode}|${item.level}`, item.threshold);
    const touched = new Set(items.map((item) => `${item.alertKey}|${item.mode}`));
    for (const key of touched) {
      const [alertKey = '', mode = ''] = key.split('|');
      const definition = definitionOf(alertKey);
      const [warning, high, critical] = (['warning', 'high', 'critical'] as const).map(
        (level) => merged.get(`${alertKey}|${mode}|${level}`) ?? 0,
      );
      const ordered =
        definition?.direction === 'below'
          ? (warning ?? 0) >= (high ?? 0) && (high ?? 0) >= (critical ?? 0)
          : (warning ?? 0) <= (high ?? 0) && (high ?? 0) <= (critical ?? 0);
      if (!ordered) {
        throw fail(
          `items.${alertKey}.${mode}`,
          definition?.direction === 'below'
            ? 'Thresholds must fall from warning to critical.'
            : 'Thresholds must rise from warning to critical.',
        );
      }
    }
    await withTransaction(this.db, async (trx) => {
      for (const item of items) {
        const definition = definitionOf(item.alertKey);
        if (!definition) continue;
        await this.repo.upsertProfile(trx, {
          ...item,
          direction: definition.direction,
          unit: definition.unit,
          defaultFor: definition.forSeconds[item.mode],
          defaultSeverity: severityFor(definition.baseSeverity, item.level),
          actorId: principal.userId,
        });
      }
      await this.audit(
        'operations.alert-profiles.updated',
        { type: 'alert-profiles', id: null },
        {
          count: items.length,
          alerts: [...new Set(items.map((item) => item.alertKey))].slice(0, 50),
        },
      );
    });
    return this.getProfiles();
  }

  /** The metrics of the unresolved alerts and incidents (a collector refreshes these). */
  async publishCounts(): Promise<void> {
    const [alerts, incidents] = await Promise.all([
      this.repo.openAlertGauges(this.db),
      this.repo.openIncidentGauges(this.db),
    ]);
    for (const severity of SEVERITIES) {
      this.deps.metrics.gauge(
        M.opsAlertsActive,
        alerts.find((row) => row.severity === severity)?.count ?? 0,
        { severity },
      );
      this.deps.metrics.gauge(
        M.opsIncidentsOpen,
        incidents.find((row) => row.severity === severity)?.count ?? 0,
        { severity },
      );
    }
  }
}

export interface AlertFiltersInput {
  status?: LifecycleStatus | undefined;
  state?: 'open' | 'resolved' | undefined;
  severity?: Severity | undefined;
  service?: string | undefined;
  environment?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

export interface CreateIncidentInput {
  title: string;
  severity: Severity;
  alertId?: string | undefined;
  affectedService?: string | undefined;
  affectedFunctionality?: string | undefined;
  environment?: string | undefined;
  ownerUserId?: string | undefined;
  jiraKey?: string | undefined;
  runbook?: string | undefined;
}

export interface UpdateIncidentInput {
  status?: LifecycleStatus | undefined;
  note?: string | undefined;
  ownerUserId?: string | null | undefined;
  rootCause?: string | null | undefined;
  resolutionNotes?: string | null | undefined;
  followUpActions?: string[] | undefined;
  affectedFunctionality?: string | null | undefined;
  jiraKey?: string | null | undefined;
  runbook?: string | null | undefined;
}

export interface MaintenanceInput {
  title: string;
  scope: string;
  startsAt: string;
  endsAt: string;
  suppress: string[];
}

export interface MaintenancePatch {
  title?: string | undefined;
  scope?: string | undefined;
  startsAt?: string | undefined;
  endsAt?: string | undefined;
  suppress?: string[] | undefined;
  status?: 'SCHEDULED' | 'CANCELLED' | undefined;
}

export interface ProfileUpdate {
  alertKey: string;
  mode: ProfileMode;
  level: ProfileLevel;
  threshold: number;
  forSeconds?: number | undefined;
  severity?: Severity | undefined;
  enabled?: boolean | undefined;
}
