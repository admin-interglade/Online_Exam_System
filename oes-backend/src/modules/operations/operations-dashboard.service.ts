import os from 'node:os';

import { sql } from 'kysely';

import type { AppDependencies } from '../../app.js';
import { M } from '../../observability/metric-names.js';
import { collectQueueHealth } from '../../queue/queue.monitor.js';

import { OperationsRepository } from './operations.repository.js';
import {
  type BucketSnapshot,
  percentOf,
  perMinute,
  quantileFromDelta,
  rangeSeconds,
} from './operations.rules.js';
import { readMetric, sumMetric } from './operations-metrics-reader.js';
import { memoryPercent } from './operations-readiness.service.js';
import type { OperationsWindowService } from './operations-window.service.js';

/** One reading of this process's cumulative counters, kept to turn them into rates over a range. */
interface Snapshot {
  readonly at: number;
  readonly buckets: BucketSnapshot;
  readonly requests: number;
  readonly fiveXx: number;
  readonly submitRequests: number;
  readonly submitFailures: number;
  readonly saveSuccess: number;
  readonly saveFailure: number;
  readonly syncFailures: number;
  readonly cacheHits: number;
  readonly cacheMisses: number;
  readonly cpuMicros: number;
}

const MAX_SNAPSHOTS = 1_600;
const MIN_GAP_MS = 5_000;

export type DashboardRange = '15m' | '1h' | '6h';

export interface DashboardQuery {
  examId?: string | undefined;
  examCycleId?: string | undefined;
  range: DashboardRange;
  environment?: string | undefined;
}

const isSubmit = (route: string | undefined) => (route ?? '').endsWith('/submit');

/**
 * The exam operations dashboard (docs/alerting-operations-api.md, decision 8): activity and
 * backlog from PostgreSQL (so it is right across instances) and latency, error and cache rates
 * from this instance's own counters, turned into per-range rates with periodic snapshots. Only
 * aggregates leave: no student, attempt, answer or payment data. The fleet-wide view is Grafana.
 */
export class OperationsDashboardService {
  private readonly snapshots: Snapshot[] = [];
  private cache: { at: number; key: string; value: unknown } | undefined;
  private readonly inflight = new Map<
    string,
    Promise<Awaited<ReturnType<OperationsDashboardService['compute']>>>
  >();

  constructor(
    private readonly deps: AppDependencies,
    private readonly windows: OperationsWindowService,
    private readonly repo = new OperationsRepository(),
  ) {}

  /** Takes a reading (at most one per few seconds); the collector calls it on every scrape too. */
  async sample(): Promise<Snapshot> {
    const last = this.snapshots[this.snapshots.length - 1];
    if (last && Date.now() - last.at < MIN_GAP_MS) return last;
    const { metrics } = this.deps;
    const [duration, requests, saves, sync, hits, misses] = await Promise.all([
      readMetric(metrics, M.httpDuration),
      readMetric(metrics, M.httpRequests),
      readMetric(metrics, M.examAnswerSave),
      sumMetric(metrics, M.examAnswerSyncFailure),
      sumMetric(metrics, M.cacheHits),
      sumMetric(metrics, M.cacheMisses),
    ]);
    const byBound = new Map<number, number>();
    for (const sample of duration) {
      if (sample.name !== `${M.httpDuration}_bucket`) continue;
      const bound = sample.labels.le === '+Inf' ? Infinity : Number(sample.labels.le);
      byBound.set(bound, (byBound.get(bound) ?? 0) + sample.value);
    }
    const bounds = [...byBound.keys()].sort((a, b) => a - b);
    const cpu = process.cpuUsage();
    const snapshot: Snapshot = {
      at: Date.now(),
      buckets: { bounds, cumulative: bounds.map((bound) => byBound.get(bound) ?? 0) },
      requests: requests.reduce((sum, item) => sum + item.value, 0),
      fiveXx: requests
        .filter((item) => item.labels.status?.startsWith('5'))
        .reduce((sum, item) => sum + item.value, 0),
      submitRequests: requests
        .filter((item) => isSubmit(item.labels.route))
        .reduce((sum, item) => sum + item.value, 0),
      submitFailures: requests
        .filter((item) => isSubmit(item.labels.route) && item.labels.status?.startsWith('5'))
        .reduce((sum, item) => sum + item.value, 0),
      saveSuccess: saves
        .filter((item) => item.labels.result !== 'failure')
        .reduce((sum, item) => sum + item.value, 0),
      saveFailure: saves
        .filter((item) => item.labels.result === 'failure')
        .reduce((sum, item) => sum + item.value, 0),
      syncFailures: sync,
      cacheHits: hits,
      cacheMisses: misses,
      cpuMicros: cpu.user + cpu.system,
    };
    this.snapshots.push(snapshot);
    if (this.snapshots.length > MAX_SNAPSHOTS)
      this.snapshots.splice(0, this.snapshots.length - MAX_SNAPSHOTS);
    return snapshot;
  }

  register(): void {
    this.deps.metrics.addCollector?.(async () => {
      await this.sample();
    });
  }

  /** The reading at the start of the range (or the oldest one we have). */
  private reference(now: Snapshot, seconds: number): Snapshot | undefined {
    const wanted = now.at - seconds * 1000;
    let chosen: Snapshot | undefined;
    for (const snapshot of this.snapshots) {
      if (snapshot === now) break;
      if (snapshot.at <= wanted) chosen = snapshot;
      else if (!chosen) chosen = snapshot;
    }
    return chosen;
  }

  async build(query: DashboardQuery) {
    const key = JSON.stringify(query);
    if (this.cache && this.cache.key === key && Date.now() - this.cache.at < 5_000) {
      return this.cache.value as Awaited<ReturnType<OperationsDashboardService['compute']>>;
    }
    // Many screens asking at once share one computation (a thundering herd would exhaust the pool).
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = this.compute(query)
        .then((value) => {
          this.cache = { at: Date.now(), key, value };
          return value;
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    return pending;
  }

  private async compute(query: DashboardQuery) {
    const { deps } = this;
    const seconds = rangeSeconds(query.range);
    const now = await this.sample();
    const before = this.reference(now, seconds);
    const elapsed = before ? (now.at - before.at) / 1000 : 0;
    const date = new Date();

    const databaseUp = await sql`select 1`.execute(deps.db).then(
      () => true,
      () => false,
    );
    const empty = { starts: 0, saves: 0, submissions: 0 };
    const [activity, sessions, health, redisStats, poolActive, poolIdle, poolWaiting] =
      await Promise.all([
        databaseUp
          ? this.repo.examActivity(deps.db, { seconds, examId: query.examId })
          : Promise.resolve(empty),
        databaseUp
          ? this.repo.activeSessions(deps.db, query.examId)
          : Promise.resolve({ attempts: 0, students: 0, byLevel: {} }),
        databaseUp
          ? collectQueueHealth(deps.db, deps.queue).catch(() => null)
          : Promise.resolve(null),
        deps.cache.enabled ? deps.cache.serverStats() : Promise.resolve(null),
        sumMetric(deps.metrics, M.dbConnectionsActive),
        sumMetric(deps.metrics, M.dbConnectionsIdle),
        sumMetric(deps.metrics, M.dbPoolWaiting),
      ]);

    const queues = (health?.queues ?? []).map((queue) => ({
      name: queue.name,
      depth: queue.depth ? queue.depth.ready + queue.depth.delayed : null,
      oldestAgeSeconds: queue.depth?.oldestAgeSeconds ?? null,
      dlq: queue.deadLetters.open,
      consumers: null as number | null,
    }));
    const consumers = await readMetric(deps.metrics, M.queueConsumers);
    for (const queue of queues) {
      const sample = consumers.find((item) => item.labels.queue === queue.name);
      if (sample) queue.consumers = sample.value;
    }
    const depthOf = (name: string) => queues.find((queue) => queue.name === name)?.depth ?? 0;

    const [health1, active1] = await Promise.all([
      readMetric(deps.metrics, M.workerHealth),
      readMetric(deps.metrics, M.workerJobsActive),
    ]);
    const workers = health1.map((sample) => ({
      name: sample.labels.worker ?? 'unknown',
      status: sample.value > 0 ? 'healthy' : 'unhealthy',
      active: active1.find((item) => item.labels.worker === sample.labels.worker)?.value ?? 0,
      lastRunAt: null as string | null,
    }));

    const windows = await this.windows.list();
    const chosen =
      windows.items.find((item) => item.examId === query.examId) ??
      windows.items.find((item) => item.state === 'ACTIVE') ??
      windows.items.find((item) => item.state === 'PREPARING' || item.state === 'GRACE');
    const rowState = chosen ? chosen.state : 'NONE';

    const delta = (field: keyof Omit<Snapshot, 'buckets' | 'at'>) =>
      before ? Math.max(0, now[field] - before[field]) : 0;
    const cpuPercent = before
      ? Math.round(
          (delta('cpuMicros') /
            ((now.at - before.at) * 1000 * Math.max(1, os.availableParallelism()))) *
            10_000,
        ) / 100
      : null;
    const hitDelta = delta('cacheHits');
    const missDelta = delta('cacheMisses');

    return {
      asOf: date.toISOString(),
      environment: query.environment ?? deps.config.env,
      range: query.range,
      window: {
        state: rowState,
        active: windows.examWindowActive,
        examId: chosen?.examId ?? null,
        startsAt: chosen?.startTime ?? null,
        endsAt: chosen?.endTime ?? null,
      },
      sessions: {
        activeStudents: sessions.students,
        activeAttempts: sessions.attempts,
        byLevel: sessions.byLevel,
      },
      rates: {
        startsPerMinute: perMinute(activity.starts, seconds),
        answersSavedPerMinute: perMinute(activity.saves, seconds),
        submissionsPerMinute: perMinute(activity.submissions, seconds),
      },
      failures: {
        answerSaveFailureRate: percentOf(
          delta('saveFailure'),
          delta('saveFailure') + delta('saveSuccess'),
        ),
        submissionFailureRate: percentOf(delta('submitFailures'), delta('submitRequests')),
        answerSyncFailures: Math.round(delta('syncFailures')),
      },
      api: {
        p95Ms: before ? quantileFromDelta(now.buckets, before.buckets, 0.95) : null,
        p99Ms: before ? quantileFromDelta(now.buckets, before.buckets, 0.99) : null,
        http5xxRate: percentOf(delta('fiveXx'), delta('requests')),
        requestRate: elapsed > 0 ? Math.round((delta('requests') / elapsed) * 100) / 100 : null,
      },
      queues,
      evaluationBacklog: depthOf('exam.evaluation'),
      proctorBacklog: depthOf('exam.proctor-events') + depthOf('exam.snapshots'),
      database: {
        available: databaseUp,
        poolActive: poolActive,
        poolIdle: poolIdle,
        poolWaiting: poolWaiting,
      },
      redis: {
        status: !deps.cache.enabled
          ? ('disabled' as const)
          : redisStats
            ? ('healthy' as const)
            : ('unhealthy' as const),
        hitRate: percentOf(hitDelta, hitDelta + missDelta),
      },
      process: { cpuPercent, memoryPercent: Math.round(memoryPercent() * 100) / 100 },
      workers,
      links: { grafanaUrl: null as string | null },
    };
  }
}
