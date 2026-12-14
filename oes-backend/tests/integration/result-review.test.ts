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
import { ResultReviewService } from '../../src/modules/result-review/index.js';
import type { AuditInput, Auditor } from '../../src/observability/audit/audit-service.js';
import { createTestOrganization } from '../helpers/database.js';
import { createRunnerQuestion } from '../helpers/exam-questions.js';
import { testConfig } from '../helpers/test-app.js';

/**
 * Result review and publication (docs/result-review-api.md) against PostgreSQL: derived review
 * statuses, decisions and their audit trail, readiness per scope, immediate, category and
 * scheduled publication (with revalidation), versions, idempotency and notifications.
 * Set TEST_DATABASE_URL to enable. The evaluation and leaderboard modules are replaced by
 * recording fakes; their own suites cover them.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;

describe.skipIf(!url)('result review and publication (PostgreSQL)', () => {
  const org = randomUUID();
  const otherOrg = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const audited: AuditInput[] = [];
  const auditor: Auditor = {
    record: (input: AuditInput) => {
      audited.push(input);
      return Promise.resolve({} as never);
    },
  };
  const examBlockers: string[] = [];
  const rankingRequests: string[] = [];
  const publishedHooks: string[] = [];
  const leaderboardCalls: string[] = [];
  let clock = new Date();
  let database: DatabaseHandle;
  let service: ResultReviewService;
  let admin: Principal;
  let outsider: Principal;
  let examId: string;
  let categoryA: string;
  let categoryB: string;
  let school: string;
  let level: string;
  let questionId: string;
  let sequence = 0;
  const attempts: Record<string, string> = {};

  async function createUser(
    role: Role,
    name: string,
    organizationId = org,
    categoryId: string | null = null,
  ): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: role === ROLES.STUDENT ? school : null,
        email: `rr.${run}.${n}@example.com`,
        mobile: `+917${run}${n}`,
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
          organization_id: organizationId,
          school_id: school,
          school_name_other: null,
          full_name: name,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: categoryId,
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
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  /** A submitted, evaluated attempt with a provisional result, and optional proctoring flags. */
  async function sat(
    key: string,
    values: {
      name: string;
      categoryId: string;
      score: number;
      result?: 'PASS' | 'FAIL';
      flaggedByRules?: boolean;
      events?: readonly ('INFO' | 'WARNING' | 'CRITICAL')[];
      evaluated?: boolean;
    },
  ) {
    const student = await createUser(ROLES.STUDENT, values.name, org, values.categoryId);
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${org}, ${examId}, ${student.userId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    const started = new Date(Date.now() - 90 * MINUTE);
    const attempt = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, school_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at, proctoring_review_status, flagged_at)
      values (${org}, ${school}, ${examId}, ${student.userId}, ${registration.rows[0]?.id ?? ''}, 1,
              'SUBMITTED', ${started}, ${new Date(started.getTime() + 90 * MINUTE)},
              ${new Date(started.getTime() + 60 * MINUTE)},
              ${values.flaggedByRules ? 'FLAGGED' : 'NONE'},
              ${values.flaggedByRules ? new Date() : null})
      returning id
    `.execute(database.db);
    const attemptId = attempt.rows[0]?.id ?? '';
    attempts[key] = attemptId;
    await sql`
      insert into exam_attempt_questions
        (attempt_id, question_id, position, section_position, section_name, marks, negative_marks)
      values (${attemptId}, ${questionId}, 1, 1, 'Section 1', 400, 0)
    `.execute(database.db);
    for (const [index, severity] of (values.events ?? []).entries()) {
      await sql`
        insert into proctoring_events
          (organization_id, attempt_id, student_id, event_type, severity, occurred_at, retention_until)
        values (${org}, ${attemptId}, ${student.userId},
                ${severity === 'CRITICAL' ? 'NO_FACE' : 'TAB_SWITCH'}, ${severity},
                ${new Date(started.getTime() + (index + 5) * MINUTE)},
                ${new Date(Date.now() + 90 * 86_400_000)})
      `.execute(database.db);
    }
    if (values.evaluated === false) return;
    const percentage = values.score / 4;
    const result = values.result ?? (percentage >= 40 ? 'PASS' : 'FAIL');
    await sql`
      insert into exam_evaluations
        (organization_id, attempt_id, exam_id, student_id, school_id, category_id,
         answer_key_version, evaluation_version, status, is_active, maximum_marks, score,
         percentage, result, qualification_status)
      values (${org}, ${attemptId}, ${examId}, ${student.userId}, ${school}, ${values.categoryId},
              1, 1, 'COMPLETED', true, 400, ${values.score}, ${percentage}, ${result},
              ${result === 'PASS' ? 'QUALIFIED' : 'NOT_QUALIFIED'})
    `.execute(database.db);
    await sql`
      insert into results
        (organization_id, school_id, exam_id, student_id, attempt_id, total_marks, marks_obtained,
         percentage, outcome, status)
      values (${org}, ${school}, ${examId}, ${student.userId}, ${attemptId}, 400, ${values.score},
              ${percentage}, ${result}, 'PROVISIONAL')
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

  const resultStatus = async (key: string) =>
    (
      await sql<{ status: string; review_status: string | null }>`
        select status, review_status from results where attempt_id = ${attempts[key] ?? ''}
      `.execute(database.db)
    ).rows[0];

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, org);
    await createTestOrganization(database.db, otherOrg);
    service = new ResultReviewService({
      db: database.db,
      audit: auditor,
      publicBaseUrl: 'https://portal.example.com',
      timeZone: 'Asia/Kolkata',
      now: () => clock,
      evaluation: {
        publicationBlockers: () => Promise.resolve([...examBlockers]),
        queueSystemRanking: (_db, input) => {
          rankingRequests.push(input.examId);
          return Promise.resolve(true);
        },
        resultsPublished: (id) => {
          publishedHooks.push(id);
          return Promise.resolve();
        },
      },
      leaderboard: {
        calculate: (_principal, id) => {
          leaderboardCalls.push(`calculate:${id}`);
          return Promise.resolve({ rankingVersion: leaderboardCalls.length });
        },
        publish: (_principal, id, body) => {
          leaderboardCalls.push(`publish:${id}:${String(body.rankingVersion)}`);
          return Promise.resolve({});
        },
      },
    });

    const category = async (code: string) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: org,
            code: `${code}-${run}`,
            name: `Category ${code} ${run}`,
            min_age: 9,
            max_age: 12,
            min_grade: 4,
            max_grade: 6,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    categoryA = await category('A');
    categoryB = await category('B');
    level = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: org, code: 'LEVEL_1', name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    school = (
      await database.db
        .insertInto('schools')
        .values({ organization_id: org, name: `Review School ${run}`, state: 'Goa' })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    examId = (
      await database.db
        .insertInto('exams')
        .values({
          organization_id: org,
          category_id: categoryA,
          exam_level_id: level,
          code: `RR-${run}`,
          title: 'Review exam',
          status: 'CLOSED',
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
    questionId = (
      await createRunnerQuestion(database.db, { organizationId: org, categoryId: categoryA })
    ).id;
    admin = await createUser(ROLES.ORGANIZATION_ADMIN, 'Admin');
    outsider = await createUser(ROLES.PORTAL_ADMIN, 'Outsider', otherOrg);

    await sat('clean', { name: 'Clean Chetan', categoryId: categoryA, score: 300 });
    await sat('warned', {
      name: 'Warned Wasim',
      categoryId: categoryA,
      score: 200,
      events: ['WARNING', 'INFO'],
    });
    await sat('critical', {
      name: 'Critical Kiran',
      categoryId: categoryA,
      score: 350,
      events: ['CRITICAL', 'WARNING'],
    });
    await sat('ruled', {
      name: 'Ruled Rhea',
      categoryId: categoryB,
      score: 120,
      flaggedByRules: true,
    });
    await sat('pending', {
      name: 'Pending Pia',
      categoryId: categoryB,
      score: 0,
      evaluated: false,
    });
  });

  afterAll(async () => {
    await database.close();
  });

  it('derives review statuses, flags and the dashboard statistics', async () => {
    const summary = await service.summary(admin, examId);
    expect(summary).toMatchObject({
      examLevel: 'LEVEL_1',
      examCycle: '2026-27',
      totalAttempts: 5,
      evaluatedAttempts: 4,
      pendingEvaluation: 1,
      // clean + warned (WARNING does not block); critical and ruled wait for review.
      eligibleResults: 2,
      pendingReview: 2,
      flaggedAttempts: 3,
      withheldAttempts: 0,
      disqualifiedAttempts: 0,
      stage: 'IN_REVIEW',
      latestPublication: null,
    });
    expect(summary.statistics).toMatchObject({
      passCount: 2,
      failCount: 0,
      passPercentage: 100,
      averageScore: 250,
      highestScore: 300,
      lowestScore: 200,
    });
    expect(summary.scoreDistribution.map((band) => band.count)).toEqual([0, 0, 1, 1, 0]);

    const flagged = await service.list(admin, examId, { flagged: 'true', page: 1, pageSize: 25 });
    expect(flagged.pagination.totalItems).toBe(3);
    // Pending review first.
    expect(flagged.items.slice(0, 2).map((item) => item.reviewStatus)).toEqual([
      'PENDING_REVIEW',
      'PENDING_REVIEW',
    ]);
    const critical = flagged.items.find((item) => item.attemptId === attempts.critical);
    expect(critical).toMatchObject({ proctoringFlags: 2, highestSeverity: 'CRITICAL' });

    const filtered = await service.list(admin, examId, {
      categoryId: categoryB,
      status: 'PENDING_EVALUATION',
      page: 1,
      pageSize: 10,
    });
    expect(filtered.items.map((item) => item.attemptId)).toEqual([attempts.pending]);
    const searched = await service.list(admin, examId, { search: 'kiran', page: 1, pageSize: 10 });
    expect(searched.items.map((item) => item.attemptId)).toEqual([attempts.critical]);
    const range = await service.list(admin, examId, {
      minPercentage: 70,
      maxPercentage: 80,
      page: 1,
      pageSize: 10,
    });
    expect(range.items.map((item) => item.attemptId)).toEqual([attempts.clean]);
    const pastEnd = await service.list(admin, examId, { page: 9, pageSize: 10 });
    expect(pastEnd).toMatchObject({ items: [], pagination: { totalItems: 5 } });

    const options = await service.options(admin, examId);
    expect(options.categories.map((option) => option.id).sort()).toEqual(
      [categoryA, categoryB].sort(),
    );

    expect(await codeOf(service.summary(outsider, examId))).toBe('NOT_FOUND');
  });

  it('shows one attempt with flags and allowed decisions, and audits the view', async () => {
    const detail = await service.attemptReview(admin, attempts.critical ?? '');
    expect(detail).toMatchObject({
      reviewStatus: 'PENDING_REVIEW',
      allowedDecisions: ['APPROVE', 'WITHHOLD', 'DISQUALIFY'],
      evaluationStatus: 'COMPLETED',
      result: { score: 350, percentage: 87.5, result: 'PASS', resultStatus: 'PROVISIONAL' },
      proctoring: { flagCount: 2, needsReview: true, highestSeverity: 'CRITICAL' },
      history: [],
    });
    expect(detail.proctoring.flags.map((flag) => flag.type)).toEqual(['NO_FACE', 'TAB_SWITCH']);
    expect(audited.some((entry) => entry.action === 'result-review.attempt.viewed')).toBe(true);
    expect(await codeOf(service.attemptReview(outsider, attempts.critical ?? ''))).toBe(
      'NOT_FOUND',
    );
  });

  it('refuses publication while attempts wait for review, with the count', async () => {
    const readiness = await service.readiness(admin, examId, { scope: 'ALL', categoryIds: [] });
    expect(readiness.ready).toBe(false);
    expect(readiness.counts).toMatchObject({ pendingReview: 2, pendingEvaluation: 1 });
    try {
      await service.publish(admin, examId, { scope: 'ALL', publishAt: null });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.code).toBe('PUBLISH_VALIDATION_FAILED');
      expect(appError.message).toBe(
        'Results cannot be published because 2 attempts are still pending review.',
      );
    }
  });

  it('records decisions with the transition rules, the audit trail and ranking requests', async () => {
    expect(
      await codeOf(service.decide(admin, attempts.pending ?? '', { decision: 'APPROVE' })),
    ).toBe('RESULT_NOT_EVALUATED');

    const approved = await service.decide(admin, attempts.critical ?? '', {
      decision: 'APPROVE',
      reason: 'Proctoring flags reviewed and no disqualifying violation found.',
    });
    expect(approved).toMatchObject({
      previousStatus: 'PENDING_REVIEW',
      reviewStatus: 'APPROVED',
      rankingRecalculationQueued: false,
    });
    // A repeated click is refused, not recorded twice.
    expect(
      await codeOf(service.decide(admin, attempts.critical ?? '', { decision: 'APPROVE' })),
    ).toBe('REVIEW_TRANSITION_NOT_ALLOWED');

    const withheld = await service.decide(admin, attempts.ruled ?? '', {
      decision: 'WITHHOLD',
      reason: 'Additional review required for proctoring violation.',
    });
    expect(withheld).toMatchObject({ reviewStatus: 'WITHHELD', rankingRecalculationQueued: true });
    expect(await resultStatus('ruled')).toEqual({ status: 'WITHHELD', review_status: 'WITHHELD' });

    const disqualified = await service.decide(admin, attempts.ruled ?? '', {
      decision: 'DISQUALIFY',
      reason: 'Confirmed unauthorized assistance during examination.',
    });
    // WITHHELD → DISQUALIFIED stays outside the population: no new ranking request.
    expect(disqualified).toMatchObject({
      previousStatus: 'WITHHELD',
      reviewStatus: 'DISQUALIFIED',
      allowedDecisions: [],
      rankingRecalculationQueued: false,
    });
    expect(rankingRequests).toEqual([examId]);
    expect(await codeOf(service.decide(admin, attempts.ruled ?? '', { decision: 'APPROVE' }))).toBe(
      'REVIEW_TRANSITION_NOT_ALLOWED',
    );

    const history = (await service.attemptReview(admin, attempts.ruled ?? '')).history;
    expect(history.map((entry) => entry.decision)).toEqual(['DISQUALIFY', 'WITHHOLD']);
    expect(history[0]?.reason).toBe('Confirmed unauthorized assistance during examination.');
    // The review trail is append-only.
    await expect(
      sql`update result_reviews set reason = 'changed' where attempt_id = ${attempts.ruled ?? ''}`.execute(
        database.db,
      ),
    ).rejects.toThrow(/append-only/);
    expect(
      audited.filter((entry) => entry.action === 'result-review.decision.recorded'),
    ).toHaveLength(3);
  });

  it('publishes one category, versions it, and makes a repeat a no-op', async () => {
    // Category A: clean, warned and critical (approved) are ready; nothing pending there.
    const ready = await service.readiness(admin, examId, {
      scope: 'CATEGORY',
      categoryIds: [categoryA],
    });
    expect(ready).toMatchObject({ ready: true, counts: { toPublish: 3, pendingReview: 0 } });
    expect(
      await codeOf(
        service.publish(admin, examId, { scope: 'CATEGORY', categoryIds: [randomUUID()] }),
      ),
    ).toBe('VALIDATION_FAILED');

    const first = await service.publish(admin, examId, {
      scope: 'CATEGORY',
      categoryIds: [categoryA],
      publishAt: null,
    });
    expect(first).toMatchObject({
      status: 'PUBLISHED',
      scope: 'CATEGORY',
      publicationVersion: 1,
      publishedCount: 3,
      published: 3,
      alreadyPublished: false,
      leaderboard: { status: 'PUBLISHED' },
    });
    expect(await resultStatus('clean')).toMatchObject({ status: 'PUBLISHED' });
    expect(await resultStatus('ruled')).toMatchObject({ status: 'WITHHELD' });
    expect(publishedHooks).toEqual([examId]);
    expect(leaderboardCalls).toEqual([`calculate:${examId}`, `publish:${examId}:1`]);

    const repeat = await service.publish(admin, examId, {
      scope: 'CATEGORY',
      categoryIds: [categoryA],
      publishAt: null,
    });
    expect(repeat).toMatchObject({ alreadyPublished: true, published: 0, publicationVersion: 1 });
    // Published results can no longer be decided here.
    expect(
      await codeOf(
        service.decide(admin, attempts.clean ?? '', {
          decision: 'WITHHOLD',
          reason: 'Too late now',
        }),
      ),
    ).toBe('REVIEW_TRANSITION_NOT_ALLOWED');
  });

  it('sends one notification per published result, even when run twice', async () => {
    const first = await service.processNotifications();
    expect(first).toEqual({ sent: 3, failed: 0 });
    expect(await service.processNotifications()).toEqual({ sent: 0, failed: 0 });
    const rows = await sql<{ user_id: string; link: string; message: string }>`
      select n.user_id, n.link, n.message from notifications n
      join results r on r.student_id = n.user_id
      where r.exam_id = ${examId} and n.category = 'RESULT'
    `.execute(database.db);
    expect(rows.rows).toHaveLength(3);
    expect(rows.rows[0]?.message).toContain('Level 1 examination result has been published');
    const status = await service.publicationStatus(admin, examId);
    expect(status.current.notifications).toEqual({ sent: 3, pending: 0 });
  });

  it('schedules, refuses a second schedule, revalidates at run time and can cancel', async () => {
    const past = new Date(clock.getTime() + 30_000).toISOString();
    expect(await codeOf(service.schedule(admin, examId, { scope: 'ALL', publishAt: past }))).toBe(
      'VALIDATION_FAILED',
    );
    // The whole exam still has an unevaluated attempt: refused at creation.
    const later = new Date(clock.getTime() + 2 * 3_600_000).toISOString();
    expect(await codeOf(service.schedule(admin, examId, { scope: 'ALL', publishAt: later }))).toBe(
      'PUBLISH_VALIDATION_FAILED',
    );

    // Category B has nothing pending except the unevaluated attempt; evaluate it.
    await sql`
      insert into exam_evaluations
        (organization_id, attempt_id, exam_id, student_id, school_id, category_id,
         answer_key_version, evaluation_version, status, is_active, maximum_marks, score,
         percentage, result, qualification_status)
      select organization_id, id, exam_id, student_id, school_id, ${categoryB}, 1, 1, 'COMPLETED',
             true, 400, 260, 65, 'PASS', 'QUALIFIED'
      from exam_attempts where id = ${attempts.pending ?? ''}
    `.execute(database.db);
    await sql`
      insert into results
        (organization_id, school_id, exam_id, student_id, attempt_id, total_marks, marks_obtained,
         percentage, outcome, status)
      select organization_id, school_id, exam_id, student_id, id, 400, 260, 65, 'PASS', 'PROVISIONAL'
      from exam_attempts where id = ${attempts.pending ?? ''}
    `.execute(database.db);

    const scheduled = await service.schedule(admin, examId, {
      scope: 'CATEGORY',
      categoryIds: [categoryB],
      publishAt: later,
    });
    expect(scheduled).toMatchObject({ status: 'SCHEDULED', publicationVersion: null });
    expect(
      await codeOf(
        service.schedule(admin, examId, {
          scope: 'CATEGORY',
          categoryIds: [categoryB],
          publishAt: later,
        }),
      ),
    ).toBe('PUBLICATION_ALREADY_SCHEDULED');
    expect((await service.summary(admin, examId)).stage).toBe('SCHEDULED');

    // Not due yet.
    expect(await service.processDueSchedules()).toEqual({ published: 0, failed: 0 });

    // Conditions change before it runs: the exam's rankings went stale. It must not publish.
    examBlockers.push('The rankings must be calculated again before publishing.');
    clock = new Date(clock.getTime() + 3 * 3_600_000);
    expect(await service.processDueSchedules()).toEqual({ published: 0, failed: 1 });
    const failed = await service.publicationStatus(admin, examId);
    expect(failed.current).toMatchObject({
      status: 'FAILED',
      failure: { code: 'PUBLISH_VALIDATION_FAILED' },
    });
    expect(await resultStatus('pending')).toMatchObject({ status: 'PROVISIONAL' });
    examBlockers.length = 0;

    // A new schedule, cancelled, then one that runs.
    const soon = new Date(clock.getTime() + 10 * MINUTE).toISOString();
    await service.schedule(admin, examId, {
      scope: 'CATEGORY',
      categoryIds: [categoryB],
      publishAt: soon,
    });
    expect((await service.cancelSchedule(admin, examId)).status).toBe('CANCELLED');
    expect(await codeOf(service.cancelSchedule(admin, examId))).toBe('PUBLICATION_NOT_SCHEDULED');

    await service.publish(admin, examId, {
      scope: 'CATEGORY',
      categoryIds: [categoryB],
      publishAt: soon,
    });
    clock = new Date(clock.getTime() + 20 * MINUTE);
    expect(await service.processDueSchedules()).toEqual({ published: 1, failed: 0 });
    const done = await service.publicationStatus(admin, examId);
    expect(done.current).toMatchObject({
      status: 'PUBLISHED',
      publicationVersion: 2,
      publishedCount: 1,
      // The disqualified attempt of category B stays out.
      disqualifiedCount: 1,
    });
    expect(done.totals).toMatchObject({ publishedCount: 4, disqualifiedCount: 1 });
    expect((await service.summary(admin, examId)).stage).toBe('PUBLISHED');
    expect(audited.filter((entry) => entry.action === 'result-publication.published')).toHaveLength(
      2,
    );
  });
});
