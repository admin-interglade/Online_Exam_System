import { randomUUID } from 'node:crypto';

import { zipSync } from 'fflate';
import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Bulk question import against PostgreSQL: parsing, validation, duplicates, storage, import
 * tracking, the error report and the review-status guard. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/admin/question-imports';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const HEADER =
  'category_code,complexity,question_text,answer_text,answer_type,marks,explanation,image_reference';

interface Row {
  rowNumber: number;
  validation: string;
  duplicate: string;
  action: string | null;
  reviewStatus: string | null;
  issues: { field: string | null; message: string }[];
}
interface Result {
  importId: string | null;
  outcome: string;
  replayed: boolean;
  errorReportAvailable: boolean;
  summary: Record<string, number | null>;
  rows: Row[];
}

describe.skipIf(!url)('bulk question import (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string }[];
  let sequence = 0;
  let code: string;

  async function createUser(role: Role, organizationId: string): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `qi.${run}.${n}@example.com`,
        mobile: `+916${run}${n}`,
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  const send = async (
    who: string | null,
    path: string,
    parts: Record<string, Buffer | [string, Buffer]>,
  ) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(parts)) {
      const [fileName, bytes] = Array.isArray(value)
        ? value
        : [name === 'file' ? 'q.csv' : 'i.zip', value];
      form.append(name, new File([bytes], fileName));
    }
    const request = new Request('http://localhost/', { method: 'POST', body: form });
    return app.inject({
      method: 'POST',
      url: `${BASE}${path}`,
      headers: {
        origin: ALLOWED_ORIGIN,
        'content-type': request.headers.get('content-type') ?? '',
        ...(who ? { 'x-test-user': who } : {}),
      },
      payload: Buffer.from(await request.arrayBuffer()),
    });
  };
  const get = (who: string | null, path: string) =>
    app.inject({
      method: 'GET',
      url: `${BASE}${path}`,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  const csv = (...lines: string[]) => Buffer.from([HEADER, ...lines].join('\n'));
  const line = (text: string, extra = '') => `${code},EASY,${text},12,INTEGER,1,,${extra}`;

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    code = `QI${run}`;
    await database.db
      .insertInto('student_categories')
      .values({
        organization_id: orgA,
        code,
        name: `Import ${run}`,
        min_age: 9,
        max_age: 12,
        min_grade: 4,
        max_grade: 6,
      })
      .execute();
    principals.set('portalA', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set('portalB', await createUser(ROLES.PORTAL_ADMIN, orgB));
    principals.set('studentA', await createUser(ROLES.STUDENT, orgA));
    principals.set('schoolAdminA', await createUser(ROLES.SCHOOL_ADMIN, orgA));

    const built = await buildTestApp({
      env,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
    });
    app = built.app;
    auditEvents = built.auditSink.events;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('is for Portal and Organization Admins only', async () => {
    expect((await get(null, '/template')).statusCode).toBe(401);
    expect((await get('studentA', '/template')).statusCode).toBe(403);
    expect((await get('schoolAdminA', '/template')).statusCode).toBe(403);
    expect((await send('schoolAdminA', '', { file: csv(line('x')) })).statusCode).toBe(403);
    expect((await get('portalA', '/template?format=xlsx')).statusCode).toBe(200);
    const template = await get('portalA', '/template?format=csv');
    expect(template.statusCode).toBe(200);
    expect(template.headers['content-disposition']).toContain('question-import-template.csv');
  });

  it('previews without saving anything', async () => {
    const result = data<Result>(
      await send('portalA', '/preview', {
        file: csv(line(`Preview ${run} one`), `NOPE,EASY,Bad,1,INTEGER,1,,`),
      }),
    );
    expect(result).toMatchObject({
      importId: null,
      outcome: 'PARTIAL',
      errorReportAvailable: false,
    });
    expect(result.summary).toMatchObject({ totalRows: 2, importedCount: null, failedCount: 1 });
    expect(result.rows[1]?.issues[0]?.field).toBe('category');
    const saved = await database.db
      .selectFrom('questions')
      .select('id')
      .where('organization_id', '=', orgA)
      .execute();
    expect(saved).toHaveLength(0);
  });

  it('imports valid rows as PENDING_REVIEW, skips duplicates, and reports the rest', async () => {
    const file = csv(
      line(`Alpha ${run} question`),
      line(`Alpha ${run} question`),
      `${code},HARD,Alpha ${run} question,12,INTEGER,1,,`,
      `${code},EASY,Bad marks ${run},12,INTEGER,0,,`,
      line(`Image ${run}`, 'pic.png'),
    );
    const zip = Buffer.from(zipSync({ 'pic.png': new Uint8Array(PNG) }));
    const result = data<Result>(await send('portalA', '', { file, images: zip }), 201);
    expect(result).toMatchObject({
      outcome: 'PARTIAL',
      replayed: false,
      errorReportAvailable: true,
    });
    expect(result.summary).toMatchObject({
      totalRows: 5,
      importedCount: 3,
      failedCount: 1,
      exactDuplicateCount: 1,
      similarDuplicateCount: 1,
      pendingReviewCount: 3,
    });
    expect(result.rows.map((row) => row.action)).toEqual([
      'IMPORTED',
      'SKIPPED',
      'IMPORTED',
      'REJECTED',
      'IMPORTED',
    ]);
    expect(result.rows[0]?.reviewStatus).toBe('PENDING_REVIEW');

    const questions = await database.db
      .selectFrom('questions')
      .select(['review_status', 'created_by', 'media_storage_key', 'type'])
      .where('organization_id', '=', orgA)
      .execute();
    expect(questions).toHaveLength(3);
    expect(questions.every((question) => question.review_status === 'PENDING_REVIEW')).toBe(true);
    expect(
      questions.every((question) => question.created_by === principals.get('portalA')?.userId),
    ).toBe(true);
    expect(questions.filter((question) => question.media_storage_key !== null)).toHaveLength(1);
    expect(auditEvents.some((event) => event.action === 'questions.import.completed')).toBe(true);

    // The stored import can be read again, and its error report downloaded by the same org only.
    const again = data<Result>(await get('portalA', `/${String(result.importId)}`));
    expect(again.summary).toEqual(result.summary);
    const report = await get('portalA', `/${String(result.importId)}/error-report`);
    expect(report.statusCode).toBe(200);
    expect(report.body).toContain('Original Row');
    expect(report.body).toContain('marks');
    expect((await get('portalB', `/${String(result.importId)}`)).statusCode).toBe(404);
    expect((await get('portalB', `/${String(result.importId)}/error-report`)).statusCode).toBe(404);
  });

  it('returns the earlier import for an identical upload instead of importing twice', async () => {
    const file = csv(line(`Replay ${run} question`));
    const first = data<Result>(await send('portalA', '', { file }), 201);
    const second = data<Result>(await send('portalA', '', { file }), 200);
    expect(second).toMatchObject({ importId: first.importId, replayed: true });
    const count = await database.db
      .selectFrom('questions')
      .select('id')
      .where('organization_id', '=', orgA)
      .where('stem', '=', `Replay ${run} question`)
      .execute();
    expect(count).toHaveLength(1);
  });

  it('treats questions already in the bank as exact duplicates', async () => {
    const result = data<Result>(
      await send('portalA', '', {
        file: csv(line(`Alpha ${run} question`), line(`Fresh ${run} question`)),
      }),
      201,
    );
    expect(result.rows.map((row) => row.action)).toEqual(['SKIPPED', 'IMPORTED']);
    expect(result.rows[0]?.duplicate).toBe('EXACT');
  });

  it('rejects unusable files with the field named', async () => {
    const noColumns = await send('portalA', '', { file: Buffer.from('a,b\n1,2\n') });
    expect(noColumns.statusCode).toBe(422);
    expect(
      noColumns.json<{ error: { details: { field: string }[] } }>().error.details[0]?.field,
    ).toBe('file.columns');
    expect(
      (await send('portalA', '', { file: ['q.pdf', Buffer.from('%PDF-1.4 x')] })).statusCode,
    ).toBe(415);
    expect(
      (await send('portalA', '', { file: csv(line('x')), images: Buffer.from('not a zip') }))
        .statusCode,
    ).toBe(415);
    const evil = Buffer.from(zipSync({ '../evil.png': new Uint8Array(PNG) }));
    const unsafe = await send('portalA', '', { file: csv(line('x')), images: evil });
    expect(unsafe.statusCode).toBe(422);
    expect(unsafe.json<{ error: { details: { field: string }[] } }>().error.details[0]?.field).toBe(
      'images',
    );
  });

  it('keeps unapproved questions out of exam papers (database guard)', async () => {
    const question = await database.db
      .selectFrom('questions')
      .select('id')
      .where('organization_id', '=', orgA)
      .where('review_status', '=', 'PENDING_REVIEW')
      .executeTakeFirstOrThrow();
    const exam = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: (
          await database.db
            .selectFrom('student_categories')
            .select('id')
            .where('code', '=', code)
            .executeTakeFirstOrThrow()
        ).id,
        exam_level_id: (
          await database.db
            .insertInto('exam_levels')
            .values({ organization_id: orgA, code: `QL-${run}`, name: 'L', sequence: 1 })
            .returning('id')
            .executeTakeFirstOrThrow()
        ).id,
        code: `QX-${run}`,
        title: 'Guard',
        duration_minutes: 30,
        total_marks: 10,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const insert = sql`insert into exam_questions (exam_id, question_id, position, marks) values (${exam.id}, ${question.id}, 1, 1)`;
    await expect(insert.execute(database.db)).rejects.toThrow(/not approved/);
    await database.db
      .updateTable('questions')
      .set({ review_status: 'APPROVED' })
      .where('id', '=', question.id)
      .execute();
    await expect(insert.execute(database.db)).resolves.toBeDefined();
  });
});
