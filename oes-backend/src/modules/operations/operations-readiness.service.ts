import os from 'node:os';
import tls from 'node:tls';

import { sql } from 'kysely';

import type { AppDependencies } from '../../app.js';
import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { withTimeout } from '../../common/utils/async.js';
import { M } from '../../observability/metric-names.js';
import { collectQueueHealth } from '../../queue/queue.monitor.js';

import { OperationsRepository, type ReadinessRow } from './operations.repository.js';
import {
  certificateStatus,
  type CheckStatus,
  daysRemaining,
  overallReadiness,
  type ReadinessResult,
} from './operations.rules.js';
import { sumMetric } from './operations-metrics-reader.js';

const CHECK_TIMEOUT_MS = 3_000;

type Check = () => Promise<{ status: CheckStatus; message: string }>;

/** Memory in use against the container limit when there is one, else the machine's memory. */
export function memoryPercent(): number {
  const limit = Math.min(os.totalmem(), process.constrainedMemory() || Infinity);
  return (process.memoryUsage().rss / limit) * 100;
}

/**
 * The pre-exam operational readiness checklist (docs/alerting-operations-api.md, decision 7).
 * Every check has a short timeout, never throws, and returns a safe message: no connection
 * strings, hosts of internal services or credentials.
 */
export class OperationsReadinessService {
  constructor(
    private readonly deps: AppDependencies,
    private readonly repo = new OperationsRepository(),
  ) {}

  private checks(): [string, Check][] {
    const { deps } = this;
    return [
      ['api', () => Promise.resolve({ status: 'ok', message: 'The API is serving requests.' })],
      [
        'postgresql',
        async () => {
          await sql`select 1`.execute(deps.db);
          return { status: 'ok', message: 'The database answers.' };
        },
      ],
      [
        'redis',
        async () => {
          if (!deps.cache.enabled) return { status: 'skipped', message: 'No cache is configured.' };
          const stats = await deps.cache.serverStats();
          return stats
            ? { status: 'ok', message: 'The cache answers.' }
            : { status: 'fail', message: 'The cache does not answer.' };
        },
      ],
      [
        'queue',
        async () => {
          const health = await collectQueueHealth(deps.db, deps.queue);
          if (!health.brokerHealthy) {
            return { status: 'fail', message: 'The message broker does not answer.' };
          }
          const alerting = health.queues.filter((queue) => queue.alerts.length > 0);
          if (alerting.length > 0 || health.outbox.alert) {
            return {
              status: 'warn',
              message: `Queue alerts: ${alerting.map((queue) => queue.name).join(', ') || 'outbox'}.`,
            };
          }
          return { status: 'ok', message: 'The queues are healthy and empty of alerts.' };
        },
      ],
      [
        'workers',
        async () => {
          const consumers = await sumMetric(deps.metrics, M.queueConsumers);
          if (!deps.config.jobs.enabled && consumers === 0) {
            return {
              status: 'skipped' as const,
              message: 'Background work runs in another deployment.',
            };
          }
          return consumers > 0
            ? {
                status: 'ok' as const,
                message: `${String(consumers)} queue consumers are running.`,
              }
            : { status: 'warn' as const, message: 'No queue consumer is running in this process.' };
        },
      ],
      [
        'object-storage',
        async () => {
          // A read of an object that does not exist: reachable storage answers "not found".
          await deps.integrations.storage.getObject('ops/readiness-probe');
          return { status: 'ok', message: 'Object storage answers.' };
        },
      ],
      [
        'cdn',
        async () => {
          const url = deps.config.operations.cdnUrl;
          if (!url) return { status: 'skipped', message: 'No CDN address is configured.' };
          const response = await fetch(url, {
            method: 'HEAD',
            signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
          });
          return response.ok
            ? { status: 'ok', message: 'The CDN answers.' }
            : { status: 'fail', message: `The CDN answered ${String(response.status)}.` };
        },
      ],
      [
        'payment-service',
        () =>
          Promise.resolve(
            deps.integrations.payments.provider === 'mock'
              ? { status: 'skipped' as const, message: 'Payments use the mock provider.' }
              : { status: 'ok' as const, message: 'The payment gateway is configured.' },
          ),
      ],
      [
        'notification-service',
        async () => {
          const health = await collectQueueHealth(deps.db, deps.queue);
          const queue = health.queues.find((item) => item.name === 'notifications');
          if (!queue?.depth)
            return { status: 'fail', message: 'The notification queue is unreachable.' };
          return queue.alerts.length > 0
            ? { status: 'warn', message: 'The notification queue has alerts.' }
            : { status: 'ok', message: 'The notification queue is healthy.' };
        },
      ],
      ['tls-certificates', () => this.tlsCheck()],
      [
        'capacity',
        async () => {
          const memory = memoryPercent();
          const active = await sumMetric(deps.metrics, M.dbConnectionsActive);
          const max = deps.config.database.pool.max;
          const poolPercent = (active / max) * 100;
          const status: CheckStatus =
            memory >= 90 || poolPercent >= 90
              ? 'fail'
              : memory >= 80 || poolPercent >= 75
                ? 'warn'
                : 'ok';
          return {
            status,
            message: `Memory ${memory.toFixed(0)}%, database pool ${poolPercent.toFixed(0)}% in use.`,
          };
        },
      ],
    ];
  }

  private async tlsCheck(): Promise<{ status: CheckStatus; message: string }> {
    const hosts = this.deps.config.operations.tlsHosts;
    if (hosts.length === 0) return { status: 'skipped', message: 'No hostname is configured.' };
    const now = new Date();
    const lines: string[] = [];
    let worst: CheckStatus = 'ok';
    const rank: Record<CheckStatus, number> = { ok: 0, skipped: 0, warn: 1, fail: 2 };
    for (const host of hosts.slice(0, 10)) {
      try {
        const validTo = await certificateExpiry(host);
        const days = daysRemaining(validTo, now);
        const status = certificateStatus(days);
        if (rank[status] > rank[worst]) worst = status;
        lines.push(`${host}: ${String(days)} days`);
      } catch {
        worst = 'fail';
        lines.push(`${host}: not reachable`);
      }
    }
    return { status: worst, message: lines.join('; ') };
  }

  async runChecks(): Promise<ReadinessResult[]> {
    const results = await Promise.all(
      this.checks().map(async ([name, check]): Promise<ReadinessResult> => {
        const started = performance.now();
        try {
          const outcome = await withTimeout(
            check(),
            CHECK_TIMEOUT_MS,
            () => new Error('The check timed out.'),
          );
          return { name, ...outcome, durationMs: Math.round(performance.now() - started) };
        } catch {
          this.deps.metrics.increment(M.opsReadinessFailed, { check: name });
          return {
            name,
            status: 'fail',
            message: 'The check failed or timed out.',
            durationMs: Math.round(performance.now() - started),
          };
        }
      }),
    );
    for (const result of results) {
      if (result.status === 'fail')
        this.deps.metrics.increment(M.opsReadinessFailed, { check: result.name });
    }
    return results;
  }

  /** Runs the checklist, stores it and returns the stored run. */
  async run(
    principal: Principal | null,
    options: { examId?: string | undefined; source?: 'MANUAL' | 'EXAM_WINDOW' } = {},
  ) {
    if (options.examId && !(await this.repo.examExists(this.deps.db, options.examId))) {
      throw new AppError('NOT_FOUND');
    }
    const startedAt = new Date();
    const results = await this.runChecks();
    const overall = overallReadiness(results);
    const id = await this.repo.insertReadiness(this.deps.db, {
      examId: options.examId ?? null,
      startedAt,
      overall,
      results,
      triggeredBy: principal?.userId ?? null,
      source: options.source ?? 'MANUAL',
    });
    await this.deps.audit.record({
      action: 'operations.readiness.run',
      outcome: 'success',
      resource: { type: 'readiness', id },
      metadata: { overall, failed: results.filter((r) => r.status === 'fail').map((r) => r.name) },
      ...(principal ? {} : { actor: { type: 'system' as const, id: null } }),
    });
    const stored = await this.repo.latestReadiness(this.deps.db, options.examId);
    return { id, row: stored?.id === id ? stored : null };
  }

  async latest(examId?: string): Promise<ReadinessRow | null> {
    return this.repo.latestReadiness(this.deps.db, examId);
  }
}

/** The expiry of the certificate a host presents on port 443 (hostnames come from configuration). */
function certificateExpiry(host: string): Promise<Date> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      { host, port: 443, servername: host, timeout: CHECK_TIMEOUT_MS, rejectUnauthorized: false },
      () => {
        const certificate = socket.getPeerCertificate();
        socket.end();
        const validTo = certificate.valid_to ? new Date(certificate.valid_to) : null;
        if (validTo && !Number.isNaN(validTo.getTime())) resolve(validTo);
        else reject(new Error('No certificate.'));
      },
    );
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('Timed out.'));
    });
    socket.on('error', reject);
  });
}
