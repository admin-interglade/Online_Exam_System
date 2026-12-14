import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import {
  type FaceMatchProvider,
  type FaceMatchResult,
  ProviderError,
} from '../../src/integrations/index.js';
import { InMemoryObjectStorage } from '../../src/integrations/storage/object-storage.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { createTestOrganization } from '../helpers/database.js';
import { attachExamQuestions, createRunnerQuestion } from '../helpers/exam-questions.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Pre-exam identity verification (docs/exam-identity-verification-api.md) against PostgreSQL:
 * the requirements, selfie comparison outcomes, policies, ID card evidence, idempotency, and the
 * start gate. Set TEST_DATABASE_URL to enable. Users are injected with an `x-test-user` header.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const BASE = '/api/v1/student/exams';

interface Verification {
  examId: string;
  required: boolean;
  profilePhotoAvailable: boolean;
  status: string;
  reason: string | null;
  message: string;
  faceMatchScore: number | null;
  reviewStatus: string;
  selfie: { submissions: number; maxSubmissions: number; canSubmit: boolean };
  idCard: { requirement: string; submitted: boolean; documentStatus: string; canSubmit: boolean };
  gate: { canStart: boolean; blockers: { code: string; message: string }[] };
}
interface ErrorBody {
  error: { code: string; message: string; details?: { field?: string; issue: string }[] };
}

/** A tiny JPEG-signed image: the server checks the type by its magic bytes and the size. */
function jpeg(seed: number): string {
  const bytes = Buffer.alloc(256, seed);
  bytes.set([0xff, 0xd8, 0xff, 0xe0], 0);
  return bytes.toString('base64');
}

/** A face-match provider the test steers: the next answer, or an outage. */
class ScriptedFaceMatch implements FaceMatchProvider {
  readonly name = 'scripted';
  next: FaceMatchResult | 'DOWN' = { outcome: 'COMPARED', score: 0.95 };
  calls = 0;

  compare(): Promise<FaceMatchResult> {
    this.calls += 1;
    if (this.next === 'DOWN') return Promise.reject(new ProviderError('scripted', 'timeout'));
    return Promise.resolve(this.next);
  }
}

describe.skipIf(!url)('exam identity verification (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const storage = new InMemoryObjectStorage();
  const faceMatch = new ScriptedFaceMatch();
  let database: DatabaseHandle;
  let app: TestApp;
  let sequence = 0;
  let category: string;
  let level: string;
  let foreignLevel: string;
  let foreignCategory: string;
  let questions: string[] = [];

  async function createUser(role: Role, organizationId: string): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `idv.${run}.${n}@example.com`,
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
          school_id: null,
          school_name_other: 'Test School',
          full_name: `Student ${n}`,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: category,
          category_status: 'ASSIGNED',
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

  async function createExam(
    options: { proctoring?: boolean; organizationId?: string } = {},
  ): Promise<string> {
    sequence += 1;
    const foreign = options.organizationId === orgB;
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: options.organizationId ?? orgA,
        category_id: foreign ? foreignCategory : category,
        exam_level_id: foreign ? foreignLevel : level,
        code: `IDV-${run}-${String(sequence)}`,
        title: `Exam ${String(sequence)}`,
        status: 'PUBLISHED',
        starts_at: new Date(Date.now() - 30 * MINUTE),
        ends_at: new Date(Date.now() + 120 * MINUTE),
        duration_minutes: 45,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: new Date(),
        proctoring_enabled: options.proctoring ?? true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (!foreign) {
      await attachExamQuestions(
        database.db,
        row.id,
        questions.map((id) => ({ id })),
      );
    }
    return row.id;
  }

  /**
   * A student who passes every eligibility check for the exam (fee, registration, consent),
   * optionally with a registered profile photo.
   */
  async function readyStudent(name: string, examId: string, photo = true): Promise<string> {
    principals.set(name, await createUser(ROLES.STUDENT, orgA));
    const id = principals.get(name)?.userId ?? '';
    await database.db
      .insertInto('payments')
      .values({
        organization_id: orgA,
        school_id: null,
        student_id: id,
        purpose: 'REGISTRATION_FEE',
        amount: '100.00',
        status: 'SUCCEEDED',
        provider: 'mock',
        idempotency_key: `idv-${randomUUID()}`,
        paid_at: new Date(),
      })
      .execute();
    await sql`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${examId}, ${id}, 'CONFIRMED', now())
    `.execute(database.db);
    expect(
      (await call(name, 'POST', `${BASE}/${examId}/consent`, { consentAccepted: true })).statusCode,
    ).toBe(200);
    if (photo) {
      const key = `${orgA}/student-photos/${randomUUID()}.jpeg`;
      await storage.putObject({
        key,
        body: Buffer.from(jpeg(1), 'base64'),
        contentType: 'image/jpeg',
      });
      await sql`
        update student_profiles set photo_storage_key = ${key}, photo_content_type = 'image/jpeg',
          photo_size_bytes = 256, photo_sha256 = ${'a'.repeat(64)}, photo_updated_at = now()
        where user_id = ${id}
      `.execute(database.db);
    }
    return id;
  }

  async function setPolicy(value: unknown): Promise<void> {
    await sql`
      delete from system_settings
      where organization_id = ${orgA} and key = 'exams.identity-verification'
    `.execute(database.db);
    if (value === null) return;
    await sql`
      insert into system_settings (scope, organization_id, key, value)
      values ('ORGANIZATION', ${orgA}, 'exams.identity-verification', ${JSON.stringify(value)}::jsonb)
    `.execute(database.db);
  }

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });
  const status = (who: string | null, examId: string) =>
    call(who, 'GET', `${BASE}/${examId}/identity-verification`);
  const selfie = (who: string, examId: string, submissionId: string, seed = 2) =>
    call(who, 'POST', `${BASE}/${examId}/identity-verification/selfie`, {
      submissionId,
      contentType: 'image/jpeg',
      data: jpeg(seed),
    });
  const idCard = (who: string, examId: string, submissionId: string) =>
    call(who, 'POST', `${BASE}/${examId}/identity-verification/id-card`, {
      submissionId,
      contentType: 'image/jpeg',
      data: jpeg(9),
    });
  const start = (who: string, examId: string) =>
    call(who, 'POST', `${BASE}/${examId}/start`, { consentConfirmed: true });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, expected = 200) => {
    expect(response.statusCode, response.body).toBe(expected);
    return response.json<{ data: T }>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const verificationRows = (studentId: string, examId: string) =>
    database.db
      .selectFrom('exam_identity_verifications')
      .selectAll()
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .execute();
  const evidenceOf = (verificationId: string) =>
    database.db
      .selectFrom('exam_identity_evidence')
      .selectAll()
      .where('verification_id', '=', verificationId)
      .execute();

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    const newCategory = async (organizationId: string, name: string) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: organizationId,
            code: `${name}-${run}`,
            name: `${name} ${run}`,
            min_age: 9,
            max_age: 12,
            min_grade: 4,
            max_grade: 6,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    category = await newCategory(orgA, 'IdvJuniors');
    foreignCategory = await newCategory(orgB, 'IdvForeign');
    const newLevel = async (organizationId: string) =>
      (
        await database.db
          .insertInto('exam_levels')
          .values({
            organization_id: organizationId,
            code: 'Level 1',
            name: 'Level 1',
            sequence: 1,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    level = await newLevel(orgA);
    foreignLevel = await newLevel(orgB);
    questions = (
      await Promise.all(
        [1, 2].map(() =>
          createRunnerQuestion(database.db, { organizationId: orgA, categoryId: category }),
        ),
      )
    ).map((question) => question.id);
    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN, orgA));

    const built = await buildTestApp({
      env,
      dbSettings: true,
      integrations: { storage, faceMatch },
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
    });
    app = built.app;
  });

  afterAll(async () => {
    await setPolicy(null);
    await app.close();
    await database.close();
  });

  it('needs a signed-in student and answers 404 for a foreign exam', async () => {
    const examId = await createExam();
    expect((await status(null, examId)).statusCode).toBe(401);
    expect((await status('portal', examId)).statusCode).toBe(403);
    await readyStudent('lost', examId);
    const foreign = await createExam({ organizationId: orgB });
    expect((await status('lost', foreign)).statusCode).toBe(404);
  });

  it('asks nothing for an exam without proctoring, and start does not need a selfie', async () => {
    const examId = await createExam({ proctoring: false });
    await readyStudent('plain', examId);
    const view = data<Verification>(await status('plain', examId));
    expect(view.required).toBe(false);
    expect(view.gate).toEqual({ canStart: true, blockers: [] });
    expect((await selfie('plain', examId, 'SELFIE-PLAIN-1')).statusCode).toBe(409);
    expect((await start('plain', examId)).statusCode).toBe(201);
  });

  it('blocks the start until a selfie verifies, then links the evidence to the attempt', async () => {
    faceMatch.next = { outcome: 'COMPARED', score: 0.95 };
    const examId = await createExam();
    const studentId = await readyStudent('happy', examId);

    const before = data<Verification>(await status('happy', examId));
    expect(before).toMatchObject({
      required: true,
      status: 'PENDING',
      profilePhotoAvailable: true,
    });
    expect(before.gate.blockers[0]?.code).toBe('IDENTITY_NOT_VERIFIED');
    const refused = await start('happy', examId);
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).details?.[0]?.field).toBe('IDENTITY_VERIFICATION');

    const verified = data<Verification>(await selfie('happy', examId, 'SELFIE-HAPPY-1'));
    expect(verified).toMatchObject({
      status: 'VERIFIED',
      faceMatchScore: 0.95,
      reviewStatus: 'NOT_REQUIRED',
    });
    expect(verified.gate.canStart).toBe(true);

    // The same capture sent again is not stored or compared twice.
    const calls = faceMatch.calls;
    data<Verification>(await selfie('happy', examId, 'SELFIE-HAPPY-1'));
    expect(faceMatch.calls).toBe(calls);
    // A new selfie after a verified one is refused.
    expect((await selfie('happy', examId, 'SELFIE-HAPPY-2')).statusCode).toBe(409);

    const started = data<{ attemptId: string }>(await start('happy', examId), 201);
    const [row] = await verificationRows(studentId, examId);
    expect(row?.attempt_id).toBe(started.attemptId);
    expect(row?.threshold).toBe('0.8000');
    const evidence = await evidenceOf(row?.id ?? '');
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({
      evidence_type: 'SELFIE',
      document_status: 'NOT_APPLICABLE',
    });

    // After the start the page shows the attempt's verification, and no more evidence is taken.
    expect(data<Verification>(await status('happy', examId)).status).toBe('VERIFIED');
    expect((await selfie('happy', examId, 'SELFIE-HAPPY-3')).statusCode).toBe(409);
  });

  it('flags a mismatch for review without blocking, unless the policy blocks', async () => {
    faceMatch.next = { outcome: 'COMPARED', score: 0.41 };
    const examId = await createExam();
    await readyStudent('mismatch', examId);
    const view = data<Verification>(await selfie('mismatch', examId, 'SELFIE-MISMATCH-1'));
    expect(view).toMatchObject({
      status: 'MISMATCH',
      reason: 'BELOW_THRESHOLD',
      reviewStatus: 'PENDING',
      faceMatchScore: 0.41,
    });
    expect(view.gate.canStart).toBe(true);

    try {
      await setPolicy({ onMismatch: 'BLOCK' });
      const blocked = data<Verification>(await status('mismatch', examId));
      expect(blocked.gate.blockers[0]?.code).toBe('IDENTITY_REVIEW_REQUIRED');
      expect((await start('mismatch', examId)).statusCode).toBe(403);
    } finally {
      await setPolicy(null);
    }
    expect((await start('mismatch', examId)).statusCode).toBe(201);
  });

  it('sends a missing profile photo and an unavailable service to manual review', async () => {
    const examId = await createExam();
    await readyStudent('nophoto', examId, false);
    faceMatch.next = { outcome: 'COMPARED', score: 0.99 };
    const noPhoto = data<Verification>(await selfie('nophoto', examId, 'SELFIE-NOPHOTO-1'));
    expect(noPhoto).toMatchObject({
      status: 'MANUAL_REVIEW',
      reason: 'NO_PROFILE_PHOTO',
      faceMatchScore: null,
      profilePhotoAvailable: false,
    });

    const other = await createExam();
    await readyStudent('outage', other);
    faceMatch.next = 'DOWN';
    const outage = data<Verification>(await selfie('outage', other, 'SELFIE-OUTAGE-1'));
    expect(outage).toMatchObject({ status: 'MANUAL_REVIEW', reason: 'SERVICE_UNAVAILABLE' });
    expect(outage.gate.canStart).toBe(true);
    faceMatch.next = { outcome: 'COMPARED', score: 0.95 };
  });

  it('asks for a retake when no face is found and stops after the allowed attempts', async () => {
    faceMatch.next = { outcome: 'NO_FACE_DETECTED' };
    const examId = await createExam();
    await readyStudent('retake', examId);
    try {
      await setPolicy({ maxSubmissions: 2 });
      const first = data<Verification>(await selfie('retake', examId, 'SELFIE-RETAKE-1'));
      expect(first.status).toBe('FAILED');
      expect(first.gate.blockers[0]?.code).toBe('IDENTITY_RETAKE_REQUIRED');
      expect(first.selfie.canSubmit).toBe(true);
      const second = data<Verification>(await selfie('retake', examId, 'SELFIE-RETAKE-2'));
      expect(second.selfie).toMatchObject({ submissions: 2, canSubmit: false });
      expect((await selfie('retake', examId, 'SELFIE-RETAKE-3')).statusCode).toBe(429);
    } finally {
      await setPolicy(null);
      faceMatch.next = { outcome: 'COMPARED', score: 0.95 };
    }
  });

  it('stores a required ID card as evidence only, and needs it to start', async () => {
    const examId = await createExam();
    const studentId = await readyStudent('idcard', examId);
    try {
      await setPolicy({ idCard: 'REQUIRED' });
      data<Verification>(await selfie('idcard', examId, 'SELFIE-IDCARD-1'));
      const before = data<Verification>(await status('idcard', examId));
      expect(before.gate.blockers.map((b) => b.code)).toEqual(['ID_CARD_REQUIRED']);
      expect((await start('idcard', examId)).statusCode).toBe(403);

      const view = data<Verification>(await idCard('idcard', examId, 'IDCARD-IDCARD-1'));
      expect(view.idCard).toMatchObject({ submitted: true, documentStatus: 'NOT_VERIFIED' });
      expect(view.gate.canStart).toBe(true);
      data<Verification>(await idCard('idcard', examId, 'IDCARD-IDCARD-1'));
      const [row] = await verificationRows(studentId, examId);
      const cards = (await evidenceOf(row?.id ?? '')).filter(
        (item) => item.evidence_type === 'ID_CARD',
      );
      expect(cards).toHaveLength(1);
      expect((await start('idcard', examId)).statusCode).toBe(201);
    } finally {
      await setPolicy(null);
    }
  });

  it('refuses an ID card when none is requested, bad images, and unregistered students', async () => {
    const examId = await createExam();
    await readyStudent('strict', examId);
    expect((await idCard('strict', examId, 'IDCARD-STRICT-1')).statusCode).toBe(409);
    const notImage = await call(
      'strict',
      'POST',
      `${BASE}/${examId}/identity-verification/selfie`,
      {
        submissionId: 'SELFIE-STRICT-1',
        contentType: 'image/jpeg',
        data: Buffer.alloc(256, 7).toString('base64'),
      },
    );
    expect(notImage.statusCode).toBe(400);

    const other = await createExam();
    expect((await selfie('strict', other, 'SELFIE-STRICT-2')).statusCode).toBe(403);
  });
});
