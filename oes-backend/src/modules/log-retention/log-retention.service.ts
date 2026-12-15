import { type Kysely, sql } from 'kysely';
import type { Logger } from 'pino';

import type { Database } from '../../database/schema.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import {
  RETENTION_DEFAULT_DAYS,
  RETENTION_RULES,
  RETENTION_TABLES,
  type RetentionTable,
} from './log-retention.policy.js';

export interface RetentionSettings {
  readonly dryRun: boolean;
  readonly batchSize: number;
  readonly runBudgetSeconds: number;
  readonly overrides: Readonly<Partial<Record<RetentionTable, number>>>;
}

export interface RetentionRunSummary {
  readonly table: RetentionTable;
  readonly retentionDays: number;
  readonly cutoff: Date;
  readonly matched: number;
  readonly deleted: number;
  readonly dryRun: boolean;
  readonly error: string | null;
}

/** A dry run counts at most this many rows per table (a count over a huge table is not free). */
const DRY_RUN_COUNT_CAP = 1_000_000;

export interface RetentionDeps {
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  readonly audit: Auditor;
  readonly settings: RetentionSettings;
  readonly now?: () => Date;
}

/**
 * The retention sweep (docs/log-retention.md): for each allow-listed housekeeping table, deletes
 * the rows older than their retention in small batches inside a time budget, or only counts them
 * in a dry run. Each table's outcome is written to `retention_runs`, and the sweep is audited.
 * It never touches a table that is not in `RETENTION_TABLES`.
 */
export class LogRetentionService {
  constructor(private readonly deps: RetentionDeps) {}

  /** The days kept per table: the defaults, with the validated overrides. */
  retentionDays(table: RetentionTable): number {
    return this.deps.settings.overrides[table] ?? RETENTION_DEFAULT_DAYS[table];
  }

  async sweep(): Promise<RetentionRunSummary[]> {
    const { settings } = this.deps;
    const deadline = this.now().getTime() + settings.runBudgetSeconds * 1000;
    const summaries: RetentionRunSummary[] = [];
    for (const table of RETENTION_TABLES) {
      // The time budget is shared by the whole sweep; a table not reached waits for the next one.
      if (this.now().getTime() >= deadline) break;
      summaries.push(await this.sweepTable(table, deadline));
    }
    const deleted = summaries.reduce((sum, item) => sum + item.deleted, 0);
    const matched = summaries.reduce((sum, item) => sum + item.matched, 0);
    if (matched > 0 || summaries.some((item) => item.error)) {
      await this.deps.audit.record({
        action: 'retention.sweep.completed',
        outcome: summaries.some((item) => item.error) ? 'failure' : 'success',
        actor: { type: 'system', id: null },
        resource: { type: 'retention', id: null },
        metadata: {
          dryRun: settings.dryRun,
          tables: summaries.length,
          matched,
          deleted,
        },
      });
    }
    return summaries;
  }

  private async sweepTable(table: RetentionTable, deadline: number): Promise<RetentionRunSummary> {
    const { db, logger, settings } = this.deps;
    const days = this.retentionDays(table);
    const cutoff = new Date(this.now().getTime() - days * 86_400_000);
    const started = await sql<{ id: string }>`
      insert into retention_runs (table_name, retention_days, cutoff, dry_run)
      values (${table}, ${days}, ${cutoff}, ${settings.dryRun}) returning id
    `.execute(db);
    const runId = started.rows[0]?.id;
    let matched = 0;
    let deleted = 0;
    let error: string | null = null;
    try {
      if (settings.dryRun) {
        matched = await this.count(table, cutoff);
      } else {
        deleted = await this.purge(table, cutoff, deadline);
        matched = deleted;
      }
    } catch (failure: unknown) {
      error = (failure instanceof Error ? failure.message : String(failure)).slice(0, 500);
      logger.warn({ table, err: failure }, 'retention sweep failed for a table');
    }
    if (runId) {
      await sql`
        update retention_runs
        set matched = ${matched}, deleted = ${deleted}, finished_at = now(), error = ${error}
        where id = ${runId}
      `.execute(db);
    }
    if (matched > 0) {
      logger.info(
        { table, retentionDays: days, matched, deleted, dryRun: settings.dryRun },
        'retention sweep',
      );
    }
    return {
      table,
      retentionDays: days,
      cutoff,
      matched,
      deleted,
      dryRun: settings.dryRun,
      error,
    };
  }

  /** Rows past retention, counted up to `DRY_RUN_COUNT_CAP`. */
  private async count(table: RetentionTable, cutoff: Date): Promise<number> {
    const rule = RETENTION_RULES[table];
    const result = await sql<{ total: string }>`
      select count(*) as total from (
        select 1 from ${sql.table(table)}
        where ${sql.raw(rule.where)} and ${sql.raw(rule.age)} < ${cutoff}
        limit ${DRY_RUN_COUNT_CAP}
      ) as expired
    `.execute(this.deps.db);
    return Number(result.rows[0]?.total ?? 0);
  }

  /** Deletes in batches (skipping rows locked by others) until none are left or time is up. */
  private async purge(table: RetentionTable, cutoff: Date, deadline: number): Promise<number> {
    const rule = RETENTION_RULES[table];
    const batch = this.deps.settings.batchSize;
    let total = 0;
    while (this.now().getTime() < deadline) {
      const result = await sql`
        delete from ${sql.table(table)} where ctid in (
          select ctid from ${sql.table(table)}
          where ${sql.raw(rule.where)} and ${sql.raw(rule.age)} < ${cutoff}
          limit ${batch}
          for update skip locked
        )
      `.execute(this.deps.db);
      const count = Number(result.numAffectedRows ?? 0);
      total += count;
      if (count < batch) break;
    }
    return total;
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}
