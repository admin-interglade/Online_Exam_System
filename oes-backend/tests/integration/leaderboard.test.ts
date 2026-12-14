import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import { AppError } from '../../src/common/errors/app-error.js';
import type { Principal } from '../../src/common/security/principal.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { LeaderboardService } from '../../src/modules/leaderboard/index.js';
import type { AuditInput, Auditor } from '../../src/observability/audit/audit-service.js';
import { createTestOrganization } from '../helpers/database.js';
import { testConfig } from '../helpers/test-app.js';

/**
 * Leaderboard (docs/leaderboard-api.md) against PostgreSQL: calculation from published results,
 * publication, versioned rules, the student read with filters and own position, immutability.
 * Set TEST_DATABASE_URL to enable. Students carry no tenant, like real sessions.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;

describe.skipIf(!url)('leaderboard (PostgreSQL)', () => {
  const org = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const audited: AuditInput[] = [];
  const auditor: Auditor = {
    record: (input: AuditInput) => {
      audited.push(input);
      return Promise.resolve({} as never);
    },
  };
  let database: DatabaseHandle;
  let service: LeaderboardService;
  let admin: Principal;
  let examId: string;
  let schoolA: string;
  let schoolB: string;
  let category: string;
  let level: string;
  let sequence = 0;
  const students: Record<string, Principal> = {};

  async function createUser(role: Role, name: string, schoolId: string | null): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: org,
        school_id: schoolId,
        email: `lb.${run}.${n}@example.com`,
        mobile: `+918${run}${n}`,
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    if (role === ROLES.STUDENT) {
      await database.db
        .insertInto('student_profiles')
        .values({
          user_id: user.id,
          organization_id: org,
          school_id: schoolId,
          school_name_other: null,
          full_name: name,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: category,
          category_status: 'ASSIGNED',
          category_review_reason: null,
        })
        .execute();
    }
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId: org, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  /** A finished attempt with a result in the given state. */
  async function sat(
    key: string,
    values: {
      name: string;
      schoolId: string;
      score: number;
      minutes: number;
      status?: 'PUBLISHED' | 'PROVISIONAL' | 'WITHHELD';
      outcome?: 'PASS' | 'FAIL' | 'DISQUALIFIED';
    },
  ) {
    const student = await createUser(ROLES.STUDENT, values.name, values.schoolId);
    students[key] = student;
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${org}, ${examId}, ${student.userId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    const started = new Date(Date.now() - 60 * MINUTE);
    const attempt = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, school_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at)
      values (${org}, ${values.schoolId}, ${examId}, ${student.userId},
              ${registration.rows[0]?.id ?? ''}, 1, 'SUBMITTED', ${started},
              ${new Date(started.getTime() + 90 * MINUTE)},
              ${new Date(started.getTime() + values.minutes * MINUTE)})
      returning id
    `.execute(database.db);
    await sql`
      insert into results
        (organization_id, school_id, exam_id, student_id, attempt_id, total_marks, marks_obtained,
         percentage, outcome, status, published_at)
      values (${org}, ${values.schoolId}, ${examId}, ${student.userId}, ${attempt.rows[0]?.id ?? ''},
              400, ${values.score}, ${values.score / 4}, ${values.outcome ?? 'PASS'},
              ${values.status ?? 'PUBLISHED'},
              ${(values.status ?? 'PUBLISHED') === 'PUBLISHED' ? new Date() : null})
    `.execute(database.db);
  }

  const codeOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return 'OK';
    } catch (error) {
      return error instanceof AppError ? error.code : String(error);
    }
  };

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, org);
    service = new LeaderboardService({
      db: database.db,
      audit: auditor,
      cacheTtlSeconds: 60,
      timeZone: 'Asia/Kolkata',
    });

    category = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: org,
          code: `LB-${run}`,
          name: `Leaderboard ${run}`,
          min_age: 9,
          max_age: 12,
          min_grade: 4,
          max_grade: 6,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    level = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: org, code: 'LEVEL_1', name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const school = async (name: string, state: string) =>
      (
        await database.db
          .insertInto('schools')
          .values({ organization_id: org, name: `${name} ${run}`, state })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    schoolA = await school('School A', 'Maharashtra');
    schoolB = await school('School B', 'Goa');
    examId = (
      await database.db
        .insertInto('exams')
        .values({
          organization_id: org,
          category_id: category,
          exam_level_id: level,
          code: `LB-${run}`,
          title: 'Leaderboard exam',
          status: 'CLOSED',
          // 2026-27 cycle (April to March, Asia/Kolkata).
          starts_at: new Date('2026-11-15T04:30:00Z'),
          ends_at: new Date('2026-11-15T10:30:00Z'),
          duration_minutes: 90,
          total_marks: 400,
          fee_amount: 0,
          published_at: new Date(),
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    admin = await createUser(ROLES.ORGANIZATION_ADMIN, 'Admin', null);

    // Expected order: top (350), fast (300, 40 min), slow (300, 60 min), low (100).
    await sat('slow', { name: 'Slow Sam', schoolId: schoolA, score: 300, minutes: 60 });
    await sat('top', { name: 'Tejas Patil', schoolId: schoolB, score: 350, minutes: 70 });
    await sat('fast', { name: 'Fast Fatima', schoolId: schoolA, score: 300, minutes: 40 });
    await sat('low', { name: 'Low Lata', schoolId: schoolA, score: 100, minutes: 80 });
    // Never ranked: not published, withheld, disqualified.
    await sat('draft', {
      name: 'Draft D',
      schoolId: schoolA,
      score: 399,
      minutes: 10,
      status: 'PROVISIONAL',
    });
    await sat('held', {
      name: 'Held H',
      schoolId: schoolA,
      score: 398,
      minutes: 10,
      status: 'WITHHELD',
    });
    await sat('dq', {
      name: 'Dq D',
      schoolId: schoolA,
      score: 397,
      minutes: 10,
      outcome: 'DISQUALIFIED',
    });
  });

  afterAll(async () => {
    await database.close();
  });

  const read = (key: string, query: Record<string, unknown> = {}) =>
    service.leaderboard(students[key] as Principal, {
      scope: 'OVERALL',
      page: 1,
      ...query,
    });

  it('shows nothing to students before publication', async () => {
    expect(await codeOf(read('top'))).toBe('LEADERBOARD_NOT_PUBLISHED');
    const options = await service.options(students.top as Principal, {});
    expect(options.leaderboards).toEqual([]);
  });

  it('reports the defaults and what can be done', async () => {
    const rules = await service.rules(admin, examId);
    expect(rules).toMatchObject({ ruleVersion: 0, isDefault: true, level: 'LEVEL_1' });
    const status = await service.status(admin, examId);
    expect(status).toMatchObject({
      examCycle: '2026-27',
      eligibleResults: 4,
      latest: null,
      canCalculate: true,
      canPublish: false,
    });
  });

  it('calculates only published, eligible results, and keeps the result unpublished', async () => {
    const result = await service.calculate(admin, examId);
    expect(result).toMatchObject({ rankingVersion: 1, processedStudents: 4, status: 'COMPLETED' });
    expect(await codeOf(read('top'))).toBe('LEADERBOARD_NOT_PUBLISHED');
    expect(audited.map((event) => event.action)).toContain('leaderboard.ranking.calculated');
  });

  it('publishes the reviewed version and shows it with masked names and own position', async () => {
    const status = await service.publish(admin, examId, { rankingVersion: 1, confirm: true });
    expect(status.published?.rankingVersion).toBe(1);

    const first = await read('low', { pageSize: 2 });
    expect(first.ranking.map((row) => [row.rank, row.studentName, row.score])).toEqual([
      [1, 'Te*** Pa***', 350],
      [2, 'Fa*** Fa***', 300],
    ]);
    expect(first.pagination).toEqual({ page: 1, pageSize: 2, totalItems: 4, totalPages: 2 });
    expect(first.studentPosition).toMatchObject({
      rank: 4,
      score: 100,
      isInsideCurrentPage: false,
    });
    expect(first.filters).toMatchObject({ examCycleId: '2026-27', level: 'LEVEL_1' });

    const mine = await read('fast', { limit: 2 });
    expect(mine.ranking.find((row) => row.isCurrentStudent)?.rank).toBe(2);
    expect(mine.studentPosition?.isInsideCurrentPage).toBe(true);
  });

  it('ranks within the student’s school by default and validates filters', async () => {
    const school = await read('low', { scope: 'SCHOOL' });
    expect(school.filters.schoolId).toBe(schoolA);
    expect(school.ranking.map((row) => row.rank)).toEqual([1, 2, 3]);
    expect(school.studentPosition?.rank).toBe(3);

    const region = await read('top', { scope: 'REGION', regionId: 'Goa' });
    expect(region.ranking).toHaveLength(1);

    expect(await codeOf(read('low', { schoolId: randomUUID() }))).toBe(
      'LEADERBOARD_FILTER_INVALID',
    );
    expect(await codeOf(read('low', { regionId: 'Atlantis' }))).toBe('LEADERBOARD_FILTER_INVALID');

    // Another school's ranking: the student is not part of it.
    const other = await read('low', { scope: 'SCHOOL', schoolId: schoolB });
    expect(other.studentPosition).toBeNull();
  });

  it('versions rules and never changes a published ranking until a new one is published', async () => {
    expect(
      await codeOf(
        service.saveRules(admin, examId, {
          ruleVersion: 5,
          rules: [{ field: 'TOTAL_SCORE', direction: 'DESC', priority: 1 }],
        }),
      ),
    ).toBe('LEADERBOARD_RULES_CONFLICT');

    const saved = await service.saveRules(admin, examId, {
      ruleVersion: 0,
      rules: [
        { field: 'TOTAL_SCORE', direction: 'DESC', priority: 1 },
        { field: 'TIME_TAKEN', direction: 'DESC', priority: 2 },
      ],
    });
    expect(saved).toMatchObject({ ruleVersion: 1, isDefault: false });

    const v2 = await service.calculate(admin, examId);
    expect(v2.rankingVersion).toBe(2);
    // Still version 1 for students: "fast" keeps rank 2.
    expect((await read('fast')).studentPosition?.rank).toBe(2);
    // Only the latest calculated version can be published; an unknown one is refused.
    expect(await codeOf(service.publish(admin, examId, { rankingVersion: 3, confirm: true }))).toBe(
      'LEADERBOARD_VERSION_CONFLICT',
    );

    await service.publish(admin, examId, { rankingVersion: 2, confirm: true });
    const after = await read('fast');
    expect(after.rankingVersion).toBe(2);
    // Longer time now wins the tie: "slow" is 2nd, "fast" 3rd.
    expect(after.studentPosition?.rank).toBe(3);

    const snapshots = await sql<{
      ranking_version: number;
      status: string;
      rule_version: number | null;
    }>`
      select ranking_version, status, rule_version from leaderboard_snapshots
      where organization_id = ${org} order by ranking_version
    `.execute(database.db);
    expect(snapshots.rows).toEqual([
      { ranking_version: 1, status: 'SUPERSEDED', rule_version: null },
      { ranking_version: 2, status: 'PUBLISHED', rule_version: 1 },
    ]);
  });

  it('keeps entries immutable and other tenants out', async () => {
    await expect(
      sql`update leaderboard_entries set overall_rank = 99`.execute(database.db),
    ).rejects.toThrow(/immutable/);

    const outsider: Principal = { ...admin, tenant: { organizationId: randomUUID() } };
    expect(await codeOf(service.status(outsider, examId))).toBe('NOT_FOUND');
  });
});
