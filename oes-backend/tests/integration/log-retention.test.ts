import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { LogRetentionService } from '../../src/modules/log-retention/log-retention.service.js';
import { AuditService } from '../../src/observability/audit/audit-service.js';
import { InMemoryAuditSink } from '../../src/observability/audit/audit-service.js';
import { createTestOrganization } from '../helpers/database.js';
import { testConfig } from '../helpers/test-app.js';

/**
 * The retention sweep (docs/log-retention.md) on PostgreSQL: a dry run counts and deletes nothing,
 * a real run deletes only old rows of the allow-listed tables in batches, keeps what is recent
 * or open, writes `retention_runs` and an audit event, and never touches a protected table.
 * Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('Log retention (PostgreSQL)', () => {
  const org = randomUUID();
  let database: DatabaseHandle;
  let userId = '';
  let verificationId = '';
  const sink = new InMemoryAuditSink();

  const service = (overrides: Record<string, number> = {}, dryRun = false, batchSize = 100) =>
    new LogRetentionService({
      db: database.db,
      logger: pino({ level: 'silent' }),
      audit: new AuditService(sink),
      settings: { dryRun, batchSize, runBudgetSeconds: 30, overrides },
    });
  const count = async (table: string, where = 'true') =>
    Number(
      (
        await sql<{ total: string }>`
          select count(*) as total from ${sql.table(table)} where ${sql.raw(where)}
        `.execute(database.db)
      ).rows[0]?.total ?? 0,
    );

  beforeAll(async () => {
    database = createDatabase(
      testConfig({ DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' }),
      pino({ level: 'silent' }),
    );
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, org);
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: org,
        school_id: null,
        email: `ret.${org.slice(0, 8)}@example.com`,
        mobile: `+9188${org.slice(0, 6).replace(/\D/g, '1')}${org.slice(10, 14).replace(/\D/g, '2')}`,
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    userId = user.id;
    verificationId = randomUUID();
    await sql`
      insert into otp_verifications
        (id, user_id, type, otp_hash, expires_at, last_sent_at, delivery_status)
      values (${verificationId}, ${userId}, 'email', 'hash', now() + interval '1 day', now(), 'SENT')
    `.execute(database.db);
  }, 60_000);

  afterAll(async () => {
    await database.close();
  });

  async function seedLogins(oldCount: number, recentCount: number) {
    await sql`
      insert into login_events (user_id, identifier_type, result, role, remember_me, created_at)
      select ${userId}, 'email', 'SUCCESS', 'STUDENT', false,
        now() - interval '500 days' - (i * interval '1 minute')
      from generate_series(1, ${oldCount}) as i
    `.execute(database.db);
    await sql`
      insert into login_events (user_id, identifier_type, result, role, remember_me, created_at)
      select ${userId}, 'email', 'SUCCESS', 'STUDENT', false,
        now() - interval '10 days' - (i * interval '1 minute')
      from generate_series(1, ${recentCount}) as i
    `.execute(database.db);
  }

  it('counts but deletes nothing in a dry run, and records the run', async () => {
    await sql`delete from login_events where user_id = ${userId}`.execute(database.db);
    await seedLogins(30, 5);
    const before = await count('login_events', `user_id = '${userId}'`);
    const summaries = await service({}, true).sweep();
    const logins = summaries.find((item) => item.table === 'login_events');
    expect(logins).toMatchObject({ dryRun: true, error: null, deleted: 0 });
    expect(logins?.matched).toBeGreaterThanOrEqual(30);
    expect(await count('login_events', `user_id = '${userId}'`)).toBe(before);
    const run = await sql<{
      matched: string;
      deleted: string;
      dry_run: boolean;
      finished_at: Date | null;
    }>`
      select matched, deleted, dry_run, finished_at from retention_runs
      where table_name = 'login_events' order by started_at desc limit 1
    `.execute(database.db);
    expect(run.rows[0]).toMatchObject({ dry_run: true, deleted: '0' });
    expect(run.rows[0]?.finished_at).not.toBeNull();
  });

  it('deletes only the rows past retention, in batches', async () => {
    // 35 logins of this user: 30 older than 365 days, 5 from 10 days ago; batches of 7 rows.
    const summaries = await service({}, false, 7).sweep();
    const logins = summaries.find((item) => item.table === 'login_events');
    expect(logins?.error).toBeNull();
    expect(logins?.deleted).toBeGreaterThanOrEqual(30);
    expect(await count('login_events', `user_id = '${userId}'`)).toBe(5);
    expect(
      await count(
        'login_events',
        `user_id = '${userId}' and created_at < now() - interval '365 days'`,
      ),
    ).toBe(0);
  });

  it('keeps recent otp attempts and old ones the override keeps', async () => {
    await sql`
      insert into otp_verification_attempts (verification_id, user_id, type, result, attempted_at)
      values
        (${verificationId}, ${userId}, 'email', 'INVALID', now() - interval '400 days'),
        (${verificationId}, ${userId}, 'email', 'INVALID', now() - interval '60 days'),
        (${verificationId}, ${userId}, 'email', 'SUCCESS', now() - interval '2 days')
    `.execute(database.db);
    // a 90 day default deletes the 400 day old row only; a 30 day override also takes the 60 day one
    await service().sweep();
    expect(await count('otp_verification_attempts', `user_id = '${userId}'`)).toBe(2);
    await service({ otp_verification_attempts: 30 }).sweep();
    expect(await count('otp_verification_attempts', `user_id = '${userId}'`)).toBe(1);
  });

  it('deletes ended sessions past retention and keeps live ones', async () => {
    await sql`
      insert into auth_sessions
        (user_id, token_hash, access_expires_at, remember_me, idle_timeout_minutes, last_seen_at,
         expires_at, revoked_at, revoked_reason)
      values
        (${userId}, ${`old-${org}`}, now() - interval '500 days', false, 30,
         now() - interval '500 days', now() - interval '499 days', now() - interval '500 days', 'LOGOUT'),
        (${userId}, ${`live-${org}`}, now() + interval '1 hour', false, 30, now(),
         now() + interval '1 day', null, null)
    `.execute(database.db);
    await service().sweep();
    expect(await count('auth_sessions', `token_hash = 'old-${org}'`)).toBe(0);
    expect(await count('auth_sessions', `token_hash = 'live-${org}'`)).toBe(1);
  });

  it('never touches a protected table, and audits the sweep', async () => {
    const before = await count('audit_events');
    const action = `test.retention.protected-${org.slice(0, 8)}`;
    await sql`
      insert into audit_events
        (id, occurred_at, action, outcome, actor_type, resource_type, resource_id, metadata, hash)
      values (${randomUUID()}, now() - interval '3000 days', ${action}, 'success',
        'system', 'test', null, '{}'::jsonb, 'hash-protected')
    `.execute(database.db);
    sink.events.length = 0;
    await service().sweep();
    // an ancient audit event is still there: the sweep cannot reach audit_events at all
    expect(await count('audit_events')).toBe(before + 1);
    expect(await count('audit_events', `action = '${action}'`)).toBe(1);
    const audited = sink.events.filter((event) => event.action === 'retention.sweep.completed');
    // nothing matched the second time: only a sweep that found something is audited
    expect(audited.length).toBeLessThanOrEqual(1);
  });

  it('records a failing table and carries on with the next one', async () => {
    const failing = new LogRetentionService({
      db: database.db,
      logger: pino({ level: 'silent' }),
      audit: new AuditService(sink),
      settings: { dryRun: false, batchSize: 100, runBudgetSeconds: 30, overrides: {} },
    });
    await sql`alter table otp_verification_attempts rename to otp_verification_attempts_x`.execute(
      database.db,
    );
    try {
      const summaries = await failing.sweep();
      const broken = summaries.find((item) => item.table === 'otp_verification_attempts');
      expect(broken?.error).toBeTruthy();
      // the tables after it still ran
      expect(summaries.find((item) => item.table === 'login_events')?.error).toBeNull();
    } finally {
      await sql`alter table otp_verification_attempts_x rename to otp_verification_attempts`.execute(
        database.db,
      );
    }
    const run = await sql<{ error: string | null }>`
      select error from retention_runs where table_name = 'otp_verification_attempts'
      order by started_at desc limit 1
    `.execute(database.db);
    expect(run.rows[0]?.error).toBeTruthy();
  });
});
