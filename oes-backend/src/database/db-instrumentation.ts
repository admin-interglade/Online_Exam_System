import { SpanKind } from '@opentelemetry/api';
import type pg from 'pg';

import { M } from '../observability/metric-names.js';
import type { MetricsRecorder } from '../observability/metrics.js';
import { getTracer, markSpanFailed, tracingActive } from '../observability/tracing.js';

/** `select`, `insert`, `update`, `delete`, or `other` (BEGIN, COMMIT, set_config, DDL ...). */
export function sqlOperation(text: string | undefined): string {
  if (!text) return 'other';
  const match = /^\s*(?:\/\*.*?\*\/\s*)?(select|insert|update|delete|with)\b/i.exec(text);
  if (!match) return 'other';
  const word = (match[1] ?? '').toLowerCase();
  // A CTE usually reads; the data-changing keyword decides when it does not.
  if (word === 'with') return /\b(insert|update|delete)\b/i.test(text) ? 'write' : 'select';
  return word;
}

/** PostgreSQL error classes that matter operationally. Codes only: messages can hold values. */
export function dbErrorClass(error: unknown): 'deadlock' | 'lock' | 'timeout' | 'other' {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === '40P01') return 'deadlock';
  if (code === '55P03') return 'lock';
  if (code === '57014') return 'timeout';
  return 'other';
}

export interface DbInstrumentationOptions {
  readonly metrics: MetricsRecorder;
  readonly slowQueryMs: number;
}

type QueryFn = (...args: unknown[]) => unknown;

/**
 * Measures every query of a pool (docs/apm-tracing-metrics-api.md, section 14): duration and count
 * by operation (never the SQL text or its parameters), slow queries, lock waits, deadlocks, the
 * wait for a pool connection, and the pool's connection gauges. When tracing is on, each query is
 * also a CLIENT span named `db <operation>` under the span that issued it, so a slow query is
 * found from its trace. Nothing here can fail a query: errors are re-thrown as they were.
 */
export function instrumentPool(pool: pg.Pool, options: DbInstrumentationOptions): void {
  const { metrics, slowQueryMs } = options;

  pool.on('connect', (client: pg.PoolClient) => {
    const original = client.query.bind(client) as unknown as QueryFn;
    (client as unknown as { query: QueryFn }).query = (...args: unknown[]) => {
      const first = args[0];
      const text =
        typeof first === 'string' ? first : (first as { text?: string } | undefined)?.text;
      const operation = sqlOperation(text);
      const startedAt = performance.now();
      const span = tracingActive()
        ? getTracer().startSpan(`db ${operation}`, {
            kind: SpanKind.CLIENT,
            attributes: { db_system: 'postgresql', db_operation: operation },
          })
        : undefined;
      const finish = (error?: unknown) => {
        const durationMs = performance.now() - startedAt;
        try {
          metrics.observe(M.dbQueryDuration, durationMs, { operation });
          metrics.increment(M.dbQueries, { operation });
          if (durationMs >= slowQueryMs) {
            metrics.increment(M.dbSlowQueries, { operation });
            span?.setAttribute('oes.slow_query', true);
          }
          if (error !== undefined) {
            const klass = dbErrorClass(error);
            metrics.increment(M.dbErrors, { class: klass });
            if (klass === 'deadlock') metrics.increment(M.dbDeadlock);
            if (klass === 'lock') metrics.increment(M.dbLockWait);
            if (span) markSpanFailed(span, error);
          }
        } catch {
          // Telemetry never changes the query's outcome.
        } finally {
          span?.end();
        }
      };
      const result = original(...args);
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        return (result as Promise<unknown>).then(
          (value) => {
            finish();
            return value;
          },
          (error: unknown) => {
            finish(error);
            throw error;
          },
        );
      }
      // Callback or stream style: not measured, and no span was left open.
      span?.end();
      return result;
    };
  });

  // Time spent waiting for a free connection (the pool is the bottleneck when this grows).
  const connect = pool.connect.bind(pool) as unknown as (...args: unknown[]) => unknown;
  (pool as unknown as { connect: (...args: unknown[]) => unknown }).connect = (...args) => {
    if (args.length > 0) return connect(...args);
    const startedAt = performance.now();
    const result = connect() as Promise<unknown>;
    void result.then(
      () => metrics.observe(M.dbPoolWaitTime, performance.now() - startedAt),
      () => metrics.observe(M.dbPoolWaitTime, performance.now() - startedAt),
    );
    return result;
  };

  metrics.addCollector?.(() => {
    metrics.gauge(M.dbConnectionsActive, Math.max(0, pool.totalCount - pool.idleCount));
    metrics.gauge(M.dbConnectionsIdle, pool.idleCount);
    metrics.gauge(M.dbPoolWaiting, pool.waitingCount);
  });
}
