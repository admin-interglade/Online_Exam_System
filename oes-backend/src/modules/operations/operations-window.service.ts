import type { AppDependencies } from '../../app.js';
import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { M } from '../../observability/metric-names.js';

import { definitionOf } from './operations.defaults.js';
import { type ExamWindowRow, OperationsRepository } from './operations.repository.js';
import {
  examWindowState,
  maintenanceActive,
  overallWindowState,
  profileOn,
} from './operations.rules.js';
import type { OperationsService } from './operations.service.js';
import { WINDOW_STATES, type WindowState } from './operations.tables.js';
import { OperationsReadinessService } from './operations-readiness.service.js';

const iso = (date: Date | null): string | null => (date ? date.toISOString() : null);

/** The state a window is in right now, from its times (the stored state may lag by a poll). */
export function liveState(row: ExamWindowRow, now: Date): WindowState {
  return examWindowState(now, {
    start: row.start_time,
    end: row.end_time,
    prepMinutes: row.prep_minutes,
    graceMinutes: row.grace_period_minutes,
  });
}

export function mapWindow(row: ExamWindowRow, now = new Date()) {
  const state = liveState(row, now);
  return {
    examId: row.exam_id,
    examCode: row.exam_code,
    examName: row.exam_title,
    examCycleId: row.exam_cycle_id,
    startTime: row.start_time.toISOString(),
    endTime: row.end_time.toISOString(),
    prepMinutes: row.prep_minutes,
    gracePeriodMinutes: row.grace_period_minutes,
    alertProfile: row.alert_profile,
    enabled: row.enabled,
    state,
    stateChangedAt: row.state_changed_at.toISOString(),
    profileOn: row.enabled && row.alert_profile === 'exam' && profileOn(state),
    readiness: row.readiness_run_id
      ? {
          runId: row.readiness_run_id,
          overall: row.readiness_overall ?? 'ok',
          completedAt: iso(row.readiness_completed_at),
        }
      : null,
  };
}

export interface WindowPatch {
  prepMinutes?: number | undefined;
  gracePeriodMinutes?: number | undefined;
  alertProfile?: 'exam' | 'normal' | undefined;
  enabled?: boolean | undefined;
  examCycleId?: string | null | undefined;
}

/**
 * Exam-window monitoring (docs/alerting-operations-api.md, decision 7): the exams that are
 * scheduled become windows (preparation, the exam, a grace period); while one is on, the
 * application reports `oes_exam_window_active = 1` and the stricter exam thresholds apply. The
 * state is always derived from the times, so a stopped poller can never leave the profile on.
 */
export class OperationsWindowService {
  private cache: { at: number; rows: ExamWindowRow[] } | undefined;
  private lastSync = 0;

  constructor(
    private readonly deps: AppDependencies,
    private readonly repo = new OperationsRepository(),
    private readonly readiness = new OperationsReadinessService(deps, repo),
  ) {}

  private get db() {
    return this.deps.db;
  }

  /** Creates and refreshes the windows of the published exams and records state changes. */
  async sync(now = new Date()): Promise<number> {
    const settings = this.deps.config.operations.examWindow;
    if (!settings.enabled) return 0;
    const exams = await this.repo.examsForWindows(this.db);
    for (const exam of exams) {
      await this.repo.upsertExamWindow(this.db, {
        examId: exam.id,
        start: exam.starts_at,
        end: exam.ends_at,
        prep: settings.prepMinutes,
        grace: settings.graceMinutes,
      });
    }
    this.cache = undefined;
    let changes = 0;
    for (const row of await this.repo.listExamWindows(this.db)) {
      const next = liveState(row, now);
      if (next === row.state) continue;
      try {
        const moved = await this.repo.transitionExamWindow(this.db, row.exam_id, row.state, next);
        if (!moved) continue; // another instance moved it first
        changes += 1;
        this.deps.logger.info(
          {
            operation: 'ops.exam-window.state-changed',
            examId: row.exam_id,
            from: row.state,
            to: next,
          },
          'exam window state changed',
        );
        await this.deps.audit.record({
          action: 'operations.exam-window.state-changed',
          outcome: 'success',
          resource: { type: 'exam-window', id: row.exam_id },
          metadata: { from: row.state, to: next },
          actor: { type: 'system', id: null },
        });
        if (next === 'PREPARING' && row.enabled) {
          const { id } = await this.readiness.run(null, {
            examId: row.exam_id,
            source: 'EXAM_WINDOW',
          });
          await this.repo.updateExamWindow(this.db, row.exam_id, { readiness_run_id: id });
        }
      } catch (error) {
        this.deps.logger.warn(
          { operation: 'ops.exam-window.sync-failed', err: error },
          'exam window update failed',
        );
      }
    }
    this.lastSync = now.getTime();
    this.cache = undefined;
    return changes;
  }

  /** The windows (cached for a few seconds: the metrics scrape and the screens ask often). */
  private async rows(): Promise<ExamWindowRow[]> {
    if (this.cache && Date.now() - this.cache.at < 5_000) return this.cache.rows;
    const rows = await this.repo.listExamWindows(this.db);
    this.cache = { at: Date.now(), rows };
    return rows;
  }

  /** Whether the exam alert profile is on right now. */
  async profileActive(now = new Date()): Promise<boolean> {
    return (await this.rows()).some(
      (row) => row.enabled && row.alert_profile === 'exam' && profileOn(liveState(row, now)),
    );
  }

  async overallState(now = new Date()): Promise<WindowState | 'NONE'> {
    const rows = (await this.rows()).filter((row) => row.enabled);
    return overallWindowState(rows.map((row) => liveState(row, now)));
  }

  async list(state?: WindowState) {
    const now = new Date();
    const rows = await this.repo.listExamWindows(this.db, undefined);
    const items = rows
      .map((row) => mapWindow(row, now))
      .filter((row) => !state || row.state === state);
    return { items, examWindowActive: await this.profileActive(now) };
  }

  async update(principal: Principal, examId: string, patch: WindowPatch) {
    const row = await this.repo.getExamWindow(this.db, examId);
    if (!row) throw new AppError('NOT_FOUND');
    await this.repo.updateExamWindow(this.db, examId, {
      ...(patch.prepMinutes !== undefined ? { prep_minutes: patch.prepMinutes } : {}),
      ...(patch.gracePeriodMinutes !== undefined
        ? { grace_period_minutes: patch.gracePeriodMinutes }
        : {}),
      ...(patch.alertProfile !== undefined ? { alert_profile: patch.alertProfile } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.examCycleId !== undefined ? { exam_cycle_id: patch.examCycleId } : {}),
      updated_by: principal.userId,
    });
    this.cache = undefined;
    await this.deps.audit.record({
      action: 'operations.exam-window.updated',
      outcome: 'success',
      resource: { type: 'exam-window', id: examId },
      metadata: { fields: Object.keys(patch) },
    });
    const next = await this.repo.getExamWindow(this.db, examId);
    if (!next) throw new AppError('NOT_FOUND');
    return mapWindow(next);
  }

  get lastSyncAt(): number {
    return this.lastSync;
  }
}

/**
 * Publishes the operational gauges when the metrics endpoint is scraped (a few seconds of cache):
 * the thresholds in force, the exam-window mode, maintenance windows and the unresolved alerts
 * and incidents. It also keeps the windows fresh, so the mode is right even when this process runs
 * no background jobs. A failure leaves the last values; nothing here touches an exam request.
 */
export class OperationsMetricsPublisher {
  private lastRefresh = 0;
  private knownScopes = new Set<string>();

  constructor(
    private readonly deps: AppDependencies,
    private readonly repo: OperationsRepository,
    private readonly service: OperationsService,
    private readonly windows: OperationsWindowService,
  ) {}

  register(): void {
    this.deps.metrics.addCollector?.(() => this.refresh());
  }

  async refresh(force = false): Promise<void> {
    const now = Date.now();
    if (!force && now - this.lastRefresh < 10_000) return;
    this.lastRefresh = now;
    const { metrics } = this.deps;
    try {
      if (now - this.windows.lastSyncAt > 60_000) await this.windows.sync(new Date(now));
      await this.service.ensureProfiles();
      const profiles = await this.repo.listProfiles(this.deps.db);
      const forSeconds = new Map<string, number>();
      for (const row of profiles) {
        if (!row.enabled || !definitionOf(row.alert_key)) continue;
        metrics.gauge(M.alertThreshold, row.threshold, {
          alert: row.alert_key,
          level: row.level,
          mode: row.mode,
        });
        const key = `${row.alert_key}|${row.mode}`;
        forSeconds.set(key, Math.min(forSeconds.get(key) ?? Infinity, row.for_seconds));
      }
      for (const [key, seconds] of forSeconds) {
        const [alert = '', mode = ''] = key.split('|');
        metrics.gauge(M.alertForSeconds, seconds, { alert, mode });
      }

      const date = new Date(now);
      metrics.gauge(M.examWindowActive, (await this.windows.profileActive(date)) ? 1 : 0);
      const overall = await this.windows.overallState(date);
      for (const state of [...WINDOW_STATES, 'NONE'] as const) {
        const value = overall === state ? 1 : 0;
        metrics.gauge(M.examWindowInfo, value, { state });
        metrics.gauge(M.examWindowState, value, { state });
      }

      await this.publishMaintenance(date);
      await this.service.publishCounts();
    } catch (error) {
      this.deps.logger.warn(
        { operation: 'ops.metrics.refresh-failed', err: error },
        'ops gauges failed',
      );
    }
  }

  private async publishMaintenance(now: Date): Promise<void> {
    const { metrics } = this.deps;
    const rows = await this.repo.maintenanceForGauges(this.deps.db);
    const active = new Set<string>();
    const startsIn = new Map<string, number>();
    for (const row of rows) {
      const window = {
        scope: row.scope,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        status: 'SCHEDULED' as const,
      };
      if (maintenanceActive(window, now)) active.add(row.scope);
      else if (row.starts_at > now) {
        const seconds = Math.round((row.starts_at.getTime() - now.getTime()) / 1000);
        startsIn.set(row.scope, Math.min(startsIn.get(row.scope) ?? Infinity, seconds));
      }
    }
    const scopes = new Set([...this.knownScopes, ...active, ...startsIn.keys()]);
    for (const scope of scopes) {
      metrics.gauge(M.maintenanceActive, active.has(scope) ? 1 : 0, { scope });
      metrics.gauge(M.maintenanceStartsIn, startsIn.get(scope) ?? 0, { scope });
    }
    this.knownScopes = scopes;
  }
}
