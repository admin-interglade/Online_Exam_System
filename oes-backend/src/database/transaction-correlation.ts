import { sql, type Transaction, TransactionBuilder } from 'kysely';

import { M } from '../observability/metric-names.js';
import { getMetrics } from '../observability/metrics.js';
import { getRequestContext } from '../observability/request-context.js';
import { injectTraceContext } from '../observability/tracing.js';

/**
 * Hands the operation's correlation id to the database (docs/structured-logging-api.md).
 *
 * Every transaction opened inside an operation (an HTTP request, a queue message, a poller tick)
 * first runs `set_config('oes.correlation_id' / 'oes.request_id', ..., true)`. The setting lives
 * for that transaction only. The trigger that wakes the background jobs (`queue_outbox_wake`,
 * migration 202612200001) copies it into the outbox event, so a job created by the exam submission
 * reaches its worker with the browser's correlation id, with no change in the code that creates
 * the job. Outside an operation nothing is set and nothing extra is sent.
 *
 * Installed once, on `TransactionBuilder.execute`, so it covers every `db.transaction()` call.
 */
let installed = false;

export function installTransactionCorrelation(): void {
  if (installed) return;
  installed = true;
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called with the right `this` below
  const original = TransactionBuilder.prototype.execute as (
    this: unknown,
    callback: (trx: Transaction<never>) => Promise<unknown>,
  ) => Promise<unknown>;
  TransactionBuilder.prototype.execute = async function execute<T>(
    this: unknown,
    callback: (trx: Transaction<never>) => Promise<T>,
  ): Promise<T> {
    const startedAt = performance.now();
    let outcome = 'commit';
    try {
      return (await original.call(this, async (trx) => {
        const context = getRequestContext();
        if (context) {
          // Best effort: a failure here must not fail the business transaction.
          try {
            const trace = injectTraceContext();
            await sql`
            select set_config('oes.correlation_id', ${context.correlationId}, true),
                   set_config('oes.request_id', ${context.requestId ?? ''}, true),
                   set_config('oes.traceparent', ${trace.traceparent ?? ''}, true),
                   set_config('oes.tracestate', ${trace.tracestate ?? ''}, true)
          `.execute(trx);
          } catch {
            // A failed statement aborts the transaction in PostgreSQL; the callback's first query
            // would then fail loudly, which is the correct signal. Nothing to do here.
          }
        }
        return callback(trx);
      })) as T;
    } catch (error: unknown) {
      outcome = 'rollback';
      throw error;
    } finally {
      getMetrics().observe(M.dbTransactionDuration, performance.now() - startedAt, { outcome });
    }
  } as typeof TransactionBuilder.prototype.execute;
}
