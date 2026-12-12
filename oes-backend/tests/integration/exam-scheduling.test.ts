import { randomUUID } from 'node:crypto';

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
 * Exam scheduling (ADR 0021) against PostgreSQL: events, slots, assignment, self-selection,
 * concurrency, reschedule, cancel, notifications and scoping. Set TEST_DATABASE_URL to enable.
 * Users are injected with an `x-test-user` header.
 */
const url = process.env.TEST_DATABASE_URL;
const EVENTS = '/api/v1/admin/exam-events';
const STUDENT_EVENTS = '/api/v1/student/exam-events';
const TEMPLATES = '/api/v1/admin/exam-templates';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface Slot {
  id: string;
  eventId: string;
  capacity: number;
  registeredCount: number;
  remainingCapacity: number;
  status: 'OPEN' | 'FULL' | 'CANCELLED';
  startsAt: string;
  endsAt: string;
  updatedAt: string;
}
interface Event {
  id: string;
  code: string;
  name: string;
  status: string;
  phase: string;
  registrationState: string;
  startsAt: string;
  endsAt: string;
  registrationClosesAt: string;
  allocationMode: string;
  durationMinutes: number;
  totalMarks: number;
  passMarks: number | null;
  slotCount: number;
  capacity: number;
  registeredCount: number;
  assignedCount: number;
  availableSlotCount: number;
  cancelledAt: string | null;
  updatedAt: string;
  templateVersion: { versionId: string; status: string } | null;
  slots: Slot[];
  allowedActions: Record<string, boolean>;
}
interface Assignment {
  registrationId: string;
  reference: string;
  student: { id: string; fullName: string };
  school: { id: string; name: string } | null;
  status: string;
  slot: { id: string } | null;
  assignedVia: string | null;
}
interface ErrorBody {
  error: { code: string; details?: { field?: string; issue: string }[] };
}
interface Template {
  id: string;
  versionId: string;
  updatedAt: string;
}

describe.skipIf(!url)('exam scheduling API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let sequence = 0;
  let categoryId: string;
  let otherCategoryId: string;
  let levelId: string;
  let level2Id: string;
  let school1: string;
  let school2: string;
  let templateVersionId: string;

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const refused = (response: InjectResponse, status: number, code: string) => {
    expect(response.statusCode, response.body).toBe(status);
    expect(errorOf(response).code).toBe(code);
    return errorOf(response);
  };
  const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

  async function createUser(
    role: Role,
    organizationId: string,
    schoolId: string | null = null,
    status = 'ACTIVE',
  ): Promise<string> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: schoolId,
        email: `sch.${run}.${n}@example.com`,
        mobile: `+917${run}${n}`,
        password_hash: 'scrypt$unused',
        status: status as 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    return user.id;
  }

  async function addPrincipal(
    key: string,
    role: Role,
    organizationId: string,
    schoolId: string | null = null,
  ): Promise<string> {
    const userId = await createUser(role, organizationId, schoolId);
    principals.set(key, {
      userId,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      // Like a real session: a student carries no tenant scope.
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId },
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return userId;
  }

  async function addStudent(
    key: string,
    options: {
      schoolId?: string | null;
      category?: string;
      categoryStatus?: 'ASSIGNED' | 'PENDING_REVIEW';
      status?: string;
      dateOfBirth?: string;
    } = {},
  ): Promise<string> {
    const schoolId = options.schoolId === undefined ? school1 : options.schoolId;
    const userId = await createUser(ROLES.STUDENT, orgA, schoolId, options.status);
    await database.db
      .insertInto('student_profiles')
      .values({
        user_id: userId,
        organization_id: orgA,
        school_id: schoolId,
        school_name_other: schoolId ? null : 'Some Other School',
        full_name: `Student ${key} ${run}`,
        date_of_birth: options.dateOfBirth ?? '2016-04-10',
        age_at_registration: 10,
        grade: 5,
        gender: 'PREFER_NOT_TO_SAY',
        parent_guardian_name: 'Guardian',
        address: 'Test address',
        // A student waiting for a category has none (ck_student_profiles_category).
        category_id:
          options.categoryStatus === 'PENDING_REVIEW' ? null : (options.category ?? categoryId),
        category_status: options.categoryStatus ?? 'ASSIGNED',
        category_review_reason:
          options.categoryStatus === 'PENDING_REVIEW' ? 'NO_MATCHING_CATEGORY' : null,
      })
      .execute();
    principals.set(key, {
      userId,
      sessionId: randomUUID(),
      roles: [ROLES.STUDENT],
      permissions: permissionsForRole(ROLES.STUDENT),
      // Like a real session: a student carries no tenant scope.
      tenant: null,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return userId;
  }

  async function approvedQuestions(count: number, topic: string) {
    await database.db
      .insertInto('questions')
      .values(
        Array.from({ length: count }, (_, index) => ({
          id: randomUUID(),
          organization_id: orgA,
          category_id: categoryId,
          exam_level_id: null,
          type: 'NUMERIC' as const,
          stem: `Question ${run} ${topic} ${String(index)}`,
          difficulty: 'MEDIUM' as const,
          topic,
          default_marks: 1,
          review_status: 'APPROVED' as const,
          is_active: true,
        })),
      )
      .execute();
  }

  /** A published actual template version: 2 questions of 5 marks, 40% to pass. */
  async function publishTemplate(overrides: Record<string, unknown> = {}): Promise<Template> {
    sequence += 1;
    const topic = `Sched ${run} ${String(sequence)}`;
    await approvedQuestions(3, topic);
    const created = data<Template>(
      await call('portalA', 'POST', TEMPLATES, {
        name: `Template ${run} ${String(sequence)}`,
        categoryId,
        examLevelId: levelId,
        templateType: 'ACTUAL',
        durationMinutes: 60,
        navigationMode: 'FREE',
        negativeMarking: { enabled: false, marksPerWrongAnswer: null },
        passing: { overallPercentage: 40 },
        progression: { type: 'NONE', value: null },
        sections: [
          {
            name: 'Only section',
            questionCount: 2,
            topics: [topic],
            difficultyMix: null,
            marksPerQuestion: 5,
            durationMinutes: null,
            minimumScore: null,
          },
        ],
        ...overrides,
      }),
      201,
    );
    return data<Template>(
      await call('portalA', 'POST', `${TEMPLATES}/${created.id}/publish`, {
        expectedUpdatedAt: created.updatedAt,
      }),
    );
  }

  const eventBody = (overrides: Record<string, unknown> = {}) => ({
    name: `Event ${run} ${String((sequence += 1))}`,
    templateVersionId,
    categoryId,
    examLevelId: levelId,
    startsAt: iso(10 * DAY),
    endsAt: iso(10 * DAY + 9 * HOUR),
    registrationOpensAt: null,
    registrationClosesAt: iso(5 * DAY),
    allocationMode: 'ADMIN_ASSIGNED',
    ...overrides,
  });
  const createEvent = async (overrides: Record<string, unknown> = {}) =>
    data<Event>(await call('portalA', 'POST', EVENTS, eventBody(overrides)), 201);
  const getEvent = async (id: string, who = 'portalA') =>
    data<Event>(await call(who, 'GET', `${EVENTS}/${id}`));
  const scheduleEvent = async (event: Event) =>
    data<Event>(
      await call('portalA', 'POST', `${EVENTS}/${event.id}/schedule`, {
        expectedUpdatedAt: event.updatedAt,
      }),
    );
  const addSlot = async (
    eventId: string,
    capacity: number,
    startOffset = 0,
    hours = 3,
  ): Promise<Slot> => {
    const event = await getEvent(eventId);
    const start = new Date(event.startsAt).getTime() + startOffset * HOUR;
    return data<Slot>(
      await call('portalA', 'POST', `${EVENTS}/${eventId}/slots`, {
        label: `Slot ${String((sequence += 1))}`,
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + hours * HOUR).toISOString(),
        capacity,
      }),
      201,
    );
  };
  /** A scheduled event with the given slot capacities. */
  async function scheduledEvent(
    capacities: number[],
    overrides: Record<string, unknown> = {},
  ): Promise<{ event: Event; slots: Slot[] }> {
    const draft = await createEvent(overrides);
    const slots: Slot[] = [];
    for (const [index, capacity] of capacities.entries()) {
      slots.push(await addSlot(draft.id, capacity, index * 4));
    }
    const event = await scheduleEvent(await getEvent(draft.id));
    return { event, slots };
  }
  const assign = (who: string, eventId: string, slotId: string, studentIds: string[]) =>
    call(who, 'POST', `${EVENTS}/${eventId}/slots/${slotId}/assignments`, { studentIds });
  const select = (who: string, eventId: string, slotId: string) =>
    call(who, 'POST', `${STUDENT_EVENTS}/${eventId}/registration`, { slotId });
  const assignmentsOf = async (eventId: string, who = 'portalA') =>
    data<Assignment[]>(await call(who, 'GET', `${EVENTS}/${eventId}/assignments?pageSize=100`));
  const notificationCount = async (userId: string) =>
    Number(
      (
        await database.db
          .selectFrom('notifications')
          .select((eb) => eb.fn.countAll<string>().as('total'))
          .where('user_id', '=', userId)
          .where('category', '=', 'EXAM_SCHEDULE')
          .executeTakeFirstOrThrow()
      ).total,
    );
  const setExam = (id: string, values: Record<string, Date | null>) =>
    database.db
      .updateTable('exams')
      .set(values as { registration_closes_at?: Date; registration_opens_at?: Date | null })
      .where('id', '=', id)
      .execute();

  let studentIds: Record<string, string> = {};

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    const category = async (code: string, min: number, max: number) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: orgA,
            code: `${code}-${run}`,
            name: `Category ${code} ${run}`,
            min_age: min,
            max_age: max,
            min_grade: 4,
            max_grade: 6,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    categoryId = await category('SC1', 9, 12);
    otherCategoryId = await category('SC2', 13, 16);
    const level = async (code: string, name: string, sequenceNo: number) =>
      (
        await database.db
          .insertInto('exam_levels')
          .values({ organization_id: orgA, code: `${code}-${run}`, name, sequence: sequenceNo })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    levelId = await level('SL1', 'Level 1', 1);
    level2Id = await level('SL2', 'Level 2', 2);
    const school = async (name: string) =>
      (
        await database.db
          .insertInto('schools')
          .values({ organization_id: orgA, name: `${name} ${run}` })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    school1 = await school('Green Hill');
    school2 = await school('Blue Lake');

    await addPrincipal('portalA', ROLES.PORTAL_ADMIN, orgA);
    await addPrincipal('portalB', ROLES.PORTAL_ADMIN, orgB);
    await addPrincipal('school1Admin', ROLES.SCHOOL_ADMIN, orgA, school1);
    await addPrincipal('school2Admin', ROLES.SCHOOL_ADMIN, orgA, school2);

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

    studentIds = {
      a1: await addStudent('a1', { schoolId: school1 }),
      a2: await addStudent('a2', { schoolId: school1 }),
      a3: await addStudent('a3', { schoolId: school1 }),
      b1: await addStudent('b1', { schoolId: school2 }),
      b2: await addStudent('b2', { schoolId: school2 }),
      pending: await addStudent('pending', { categoryStatus: 'PENDING_REVIEW' }),
      suspended: await addStudent('suspended', { status: 'SUSPENDED' }),
      otherCat: await addStudent('otherCat', { category: otherCategoryId }),
    };
    templateVersionId = (await publishTemplate()).versionId;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('needs a session, the right role and keeps other organizations out', async () => {
    expect((await call(null, 'GET', EVENTS)).statusCode).toBe(401);
    expect((await call('a1', 'GET', EVENTS)).statusCode).toBe(403);
    expect((await call('school1Admin', 'POST', EVENTS, eventBody())).statusCode).toBe(403);
    expect((await call('school1Admin', 'GET', EVENTS)).statusCode).toBe(200);
    expect((await call('portalA', 'GET', STUDENT_EVENTS)).statusCode).toBe(403);
    expect((await call(null, 'GET', STUDENT_EVENTS)).statusCode).toBe(401);
    const event = await createEvent();
    expect((await call('portalB', 'GET', `${EVENTS}/${event.id}`)).statusCode).toBe(404);
    const options = data<{
      categories: { id: string }[];
      allocationModes: string[];
      timeZone: string;
    }>(await call('portalA', 'GET', `${EVENTS}/options`));
    expect(options.categories.map((item) => item.id)).toContain(categoryId);
    expect(options.allocationModes).toEqual(['ADMIN_ASSIGNED', 'SELF_SELECT']);
  });

  it('creates a draft event from a published template and copies its duration and marks', async () => {
    const event = await createEvent({ name: `Created ${run}` });
    expect(event).toMatchObject({
      status: 'DRAFT',
      phase: 'DRAFT',
      registrationState: 'UNAVAILABLE',
      durationMinutes: 60,
      totalMarks: 10,
      passMarks: 4,
      slotCount: 0,
      allocationMode: 'ADMIN_ASSIGNED',
    });
    expect(event.code).toMatch(/^EV-\d{8}-[A-Z0-9]{4}$/);
    expect(event.templateVersion).toMatchObject({
      versionId: templateVersionId,
      status: 'PUBLISHED',
    });
    expect(event.allowedActions).toMatchObject({ edit: true, schedule: true, assign: false });

    const listed = data<Event[]>(
      await call(
        'portalA',
        'GET',
        `${EVENTS}?q=${encodeURIComponent(`Created ${run}`)}&phase=DRAFT`,
      ),
    );
    expect(listed.map((item) => item.id)).toEqual([event.id]);
    // A school admin never sees drafts.
    expect((await call('school1Admin', 'GET', `${EVENTS}/${event.id}`)).statusCode).toBe(404);
    expect(
      data<Event[]>(
        await call('school1Admin', 'GET', `${EVENTS}?q=${encodeURIComponent(`Created ${run}`)}`),
      ),
    ).toEqual([]);
  });

  it('checks the template, category, level and the date rules', async () => {
    const draftTemplate = await call('portalA', 'POST', TEMPLATES, {
      name: `Unpublished ${run}`,
      categoryId,
      examLevelId: levelId,
      templateType: 'ACTUAL',
      durationMinutes: 30,
      navigationMode: 'FREE',
      negativeMarking: { enabled: false, marksPerWrongAnswer: null },
      passing: { overallPercentage: 40 },
      progression: { type: 'NONE', value: null },
      sections: [
        {
          name: 'S',
          questionCount: 1,
          topics: [],
          difficultyMix: null,
          marksPerQuestion: 1,
          durationMinutes: null,
          minimumScore: null,
        },
      ],
    });
    const draft = data<Template>(draftTemplate, 201);
    const practice = await publishTemplate({ templateType: 'PRACTICE' });
    const otherLevel = await publishTemplate({ examLevelId: level2Id });

    const fieldOf = async (overrides: Record<string, unknown>) => {
      const response = await call('portalA', 'POST', EVENTS, eventBody(overrides));
      expect(response.statusCode, response.body).toBe(400);
      return errorOf(response).details?.map((detail) => detail.field);
    };
    expect(await fieldOf({ templateVersionId: draft.versionId })).toEqual(['templateVersionId']);
    expect(await fieldOf({ templateVersionId: practice.versionId })).toEqual(['templateVersionId']);
    expect(await fieldOf({ templateVersionId: otherLevel.versionId })).toEqual([
      'templateVersionId',
    ]);
    expect(await fieldOf({ templateVersionId: randomUUID() })).toEqual(['templateVersionId']);
    expect(
      await fieldOf({ categoryId: randomUUID(), templateVersionId: templateVersionId }),
    ).toContain('categoryId');
    expect(await fieldOf({ startsAt: iso(10 * DAY), endsAt: iso(9 * DAY) })).toEqual(['endsAt']);
    expect(await fieldOf({ registrationClosesAt: iso(11 * DAY) })).toEqual([
      'registrationClosesAt',
    ]);
    expect(
      await fieldOf({ registrationOpensAt: iso(6 * DAY), registrationClosesAt: iso(5 * DAY) }),
    ).toEqual(['registrationOpensAt']);
    expect((await call('portalA', 'POST', EVENTS, { ...eventBody(), extra: 1 })).statusCode).toBe(
      400,
    );
    expect(
      (await call('portalA', 'POST', EVENTS, { ...eventBody(), startsAt: 'tomorrow' })).statusCode,
    ).toBe(400);
  });

  it('schedules a draft, then only the name can be edited', async () => {
    const selfSelect = await createEvent({ allocationMode: 'SELF_SELECT' });
    const refusal = refused(
      await call('portalA', 'POST', `${EVENTS}/${selfSelect.id}/schedule`, {
        expectedUpdatedAt: selfSelect.updatedAt,
      }),
      422,
      'EVENT_NOT_SCHEDULABLE',
    );
    expect(refusal.details?.map((detail) => detail.field)).toEqual(['slots']);

    const { event } = await scheduledEvent([10]);
    expect(event).toMatchObject({
      status: 'PUBLISHED',
      phase: 'REGISTRATION_OPEN',
      registrationState: 'OPEN',
      slotCount: 1,
      capacity: 10,
      availableSlotCount: 1,
    });
    expect(event.allowedActions).toMatchObject({
      edit: true,
      schedule: false,
      reschedule: true,
      cancel: true,
      assign: true,
    });
    const renamed = data<Event>(
      await call('portalA', 'PUT', `${EVENTS}/${event.id}`, {
        name: `Renamed ${run}`,
        expectedUpdatedAt: event.updatedAt,
      }),
    );
    expect(renamed.name).toBe(`Renamed ${run}`);
    refused(
      await call('portalA', 'PUT', `${EVENTS}/${event.id}`, { startsAt: iso(20 * DAY) }),
      409,
      'EVENT_LOCKED',
    );
    // A stale edit is a conflict.
    refused(
      await call('portalA', 'PUT', `${EVENTS}/${event.id}`, {
        name: 'Stale',
        expectedUpdatedAt: event.updatedAt,
      }),
      409,
      'CONFLICT',
    );
    // A draft is edited freely.
    const draft = await createEvent();
    const edited = data<Event>(
      await call('portalA', 'PUT', `${EVENTS}/${draft.id}`, {
        startsAt: iso(12 * DAY),
        endsAt: iso(12 * DAY + 6 * HOUR),
        allocationMode: 'SELF_SELECT',
      }),
    );
    expect(edited.allocationMode).toBe('SELF_SELECT');
  });

  it('enforces the slot rules, capacity below the assigned count and deleting a used slot', async () => {
    const { event, slots } = await scheduledEvent([3, 5]);
    const slot = slots[0] as Slot;
    const bad = async (payload: Record<string, unknown>, field: string) => {
      const response = await call('portalA', 'POST', `${EVENTS}/${event.id}/slots`, payload);
      expect(response.statusCode, response.body).toBe(400);
      expect(errorOf(response).details?.map((detail) => detail.field)).toContain(field);
    };
    const start = new Date(event.startsAt).getTime();
    await bad(
      {
        startsAt: new Date(start - HOUR).toISOString(),
        endsAt: new Date(start + HOUR).toISOString(),
        capacity: 5,
      },
      'startsAt',
    );
    await bad(
      {
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + 10 * HOUR).toISOString(),
        capacity: 5,
      },
      'endsAt',
    );
    await bad(
      {
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start - HOUR).toISOString(),
        capacity: 5,
      },
      'endsAt',
    );
    for (const capacity of [0, -1, 2.5, 100_001]) {
      await bad(
        {
          startsAt: new Date(start).toISOString(),
          endsAt: new Date(start + HOUR).toISOString(),
          capacity,
        },
        'capacity',
      );
    }

    const assigned = data<{ slot: Slot }>(
      await assign('portalA', event.id, slot.id, [studentIds.a1 ?? '', studentIds.a2 ?? '']),
      201,
    );
    expect(assigned.slot).toMatchObject({
      registeredCount: 2,
      remainingCapacity: 1,
      status: 'OPEN',
    });
    const lowered = refused(
      await call('portalA', 'PUT', `${EVENTS}/${event.id}/slots/${slot.id}`, { capacity: 1 }),
      409,
      'SLOT_CAPACITY_BELOW_ASSIGNED',
    );
    expect(lowered.details?.[0]).toMatchObject({ field: 'capacity' });
    const raised = data<Slot>(
      await call('portalA', 'PUT', `${EVENTS}/${event.id}/slots/${slot.id}`, { capacity: 2 }),
    );
    expect(raised).toMatchObject({ capacity: 2, status: 'FULL', remainingCapacity: 0 });
    refused(
      await call('portalA', 'DELETE', `${EVENTS}/${event.id}/slots/${slot.id}`),
      409,
      'SLOT_HAS_ASSIGNMENTS',
    );
    const empty = slots[1] as Slot;
    expect(
      (await call('portalA', 'DELETE', `${EVENTS}/${event.id}/slots/${empty.id}`)).statusCode,
    ).toBe(204);
    expect((await getEvent(event.id)).slotCount).toBe(1);
    // Changing a used slot's times keeps its students and notifies them.
    const before = await notificationCount(studentIds.a1 ?? '');
    await call('portalA', 'PUT', `${EVENTS}/${event.id}/slots/${slot.id}`, {
      startsAt: new Date(start + HOUR).toISOString(),
      endsAt: new Date(start + 3 * HOUR).toISOString(),
    });
    expect(await notificationCount(studentIds.a1 ?? '')).toBe(before + 1);
    const history = data<{ kind: string; affectedStudents: number }[]>(
      await call('portalA', 'GET', `${EVENTS}/${event.id}/history`),
    );
    expect(history.map((item) => item.kind)).toEqual(['SLOT_CHANGED', 'SCHEDULED']);
  });

  it('assigns students all or nothing and explains each refusal', async () => {
    const { event, slots } = await scheduledEvent([2, 5]);
    const small = slots[0] as Slot;
    const big = slots[1] as Slot;
    const ids = studentIds;

    // Ineligible and unknown students: nothing is saved, each is explained.
    const rejected = refused(
      await assign('portalA', event.id, big.id, [
        ids.a1 ?? '',
        ids.pending ?? '',
        ids.suspended ?? '',
        ids.otherCat ?? '',
        randomUUID(),
      ]),
      422,
      'ASSIGNMENT_REJECTED',
    );
    const reasons = (rejected.details ?? []).map((detail) => detail.issue.split(':')[0]);
    expect(reasons.sort()).toEqual(
      [
        'ACCOUNT_INACTIVE',
        'CATEGORY_REVIEW_PENDING',
        'NOT_ELIGIBLE_CATEGORY',
        'OUT_OF_SCOPE',
      ].sort(),
    );
    expect(rejected.details?.every((detail) => detail.field?.startsWith('studentIds.'))).toBe(true);
    expect(await assignmentsOf(event.id)).toEqual([]);

    // The batch does not fit: nothing is saved.
    const full = refused(
      await assign('portalA', event.id, small.id, [ids.a1 ?? '', ids.a2 ?? '', ids.a3 ?? '']),
      409,
      'SLOT_FULL',
    );
    expect(full.details?.map((detail) => detail.field)).toEqual([
      'capacity',
      'registeredCount',
      'requested',
    ]);
    expect(await assignmentsOf(event.id)).toEqual([]);

    const ok = data<{
      assigned: { registrationId: string; reference: string }[];
      slot: Slot;
      notifications: { students: number; schools: number };
    }>(await assign('portalA', event.id, small.id, [ids.a1 ?? '', ids.b1 ?? '']), 201);
    expect(ok.assigned).toHaveLength(2);
    expect(ok.assigned[0]?.reference).toMatch(/^REG-[0-9A-F]{8}$/);
    expect(ok.slot).toMatchObject({ registeredCount: 2, status: 'FULL' });
    // Both students and both schools' admins were queued (in-app), nothing is claimed as delivered.
    expect(ok.notifications).toEqual({ students: 2, schools: 2 });

    // Duplicate registrations and a full slot.
    const duplicate = refused(
      await assign('portalA', event.id, big.id, [ids.a1 ?? '']),
      422,
      'ASSIGNMENT_REJECTED',
    );
    expect(duplicate.details?.[0]?.issue).toMatch(/^ALREADY_ASSIGNED:/);
    refused(await assign('portalA', event.id, small.id, [ids.a2 ?? '']), 409, 'SLOT_FULL');
    refused(
      await assign('portalA', event.id, big.id, [ids.a2 ?? '', ids.a2 ?? '']),
      400,
      'VALIDATION_FAILED',
    );

    const rows = await assignmentsOf(event.id);
    expect(rows.map((row) => row.assignedVia)).toEqual(['ADMIN', 'ADMIN']);
    expect(rows.every((row) => row.status === 'CONFIRMED' && row.slot?.id === small.id)).toBe(true);
    expect(await notificationCount(ids.a1 ?? '')).toBeGreaterThanOrEqual(1);
    const refreshed = await getEvent(event.id);
    expect(refreshed).toMatchObject({
      registeredCount: 2,
      assignedCount: 2,
      availableSlotCount: 1,
    });
  });

  it('confines school admins to their own school', async () => {
    const { event, slots } = await scheduledEvent([10]);
    const slot = slots[0] as Slot;
    const ids = studentIds;

    const pool = data<{ studentId: string; school: { id: string } | null }[]>(
      await call('school1Admin', 'GET', `${EVENTS}/${event.id}/eligible-students?pageSize=100`),
    );
    expect(pool.length).toBeGreaterThan(0);
    expect(pool.every((item) => item.school?.id === school1)).toBe(true);
    expect(pool.map((item) => item.studentId)).not.toContain(ids.b1);
    // A central admin can narrow the pool to one school and sees ineligible students with reasons.
    const central = data<
      { studentId: string; eligibility: { eligible: boolean; reason: string | null } }[]
    >(
      await call(
        'portalA',
        'GET',
        `${EVENTS}/${event.id}/eligible-students?pageSize=100&schoolId=${school1}`,
      ),
    );
    expect(central.find((item) => item.studentId === ids.suspended)?.eligibility).toEqual({
      eligible: false,
      reason: 'ACCOUNT_INACTIVE',
    });
    // A student still waiting for a category belongs to no category pool.
    expect(central.map((item) => item.studentId)).not.toContain(ids.pending);
    expect(central.map((item) => item.studentId)).not.toContain(ids.otherCat);

    // A student of another school is "not found" for the school admin.
    const outside = refused(
      await assign('school1Admin', event.id, slot.id, [ids.b1 ?? '']),
      422,
      'ASSIGNMENT_REJECTED',
    );
    expect(outside.details?.[0]?.issue).toMatch(/^OUT_OF_SCOPE:/);

    const ok = data<{ notifications: { students: number; schools: number } }>(
      await assign('school1Admin', event.id, slot.id, [ids.a1 ?? '', ids.a2 ?? '']),
      201,
    );
    expect(ok.notifications).toEqual({ students: 2, schools: 0 });
    expect((await assignmentsOf(event.id, 'school1Admin')).map((row) => row.assignedVia)).toEqual([
      'SCHOOL',
      'SCHOOL',
    ]);

    await assign('portalA', event.id, slot.id, [ids.b1 ?? '']);
    expect((await assignmentsOf(event.id, 'school2Admin')).map((row) => row.student.id)).toEqual([
      ids.b1,
    ]);
    expect((await assignmentsOf(event.id, 'school1Admin')).map((row) => row.school?.id)).toEqual([
      school1,
      school1,
    ]);
    // Students cannot assign, school admins cannot move.
    expect((await assign('a3', event.id, slot.id, [ids.a3 ?? ''])).statusCode).toBe(403);
    expect(
      (
        await call(
          'school1Admin',
          'POST',
          `${EVENTS}/${event.id}/assignments/${randomUUID()}/move`,
          {
            slotId: slot.id,
          },
        )
      ).statusCode,
    ).toBe(403);
  });

  it('lets students choose a slot before the deadline and refuses the rest', async () => {
    const { event, slots } = await scheduledEvent([1, 3], { allocationMode: 'SELF_SELECT' });
    const one = slots[0] as Slot;
    const three = slots[1] as Slot;

    const listed = data<
      { id: string; eligibility: { eligible: boolean }; myRegistration: unknown }[]
    >(await call('a1', 'GET', STUDENT_EVENTS));
    const mine = listed.find((item) => item.id === event.id);
    expect(mine).toMatchObject({ eligibility: { eligible: true }, myRegistration: null });
    const detail = data<{ slots: (Slot & { registeredCount?: number })[] }>(
      await call('a1', 'GET', `${STUDENT_EVENTS}/${event.id}`),
    );
    expect(detail.slots).toHaveLength(2);
    // Viewing reserves nothing and hides internal counts.
    expect(detail.slots[0]).not.toHaveProperty('registeredCount');
    expect((await getEvent(event.id)).registeredCount).toBe(0);
    // Other categories do not see the event at all.
    expect((await call('otherCat', 'GET', `${STUDENT_EVENTS}/${event.id}`)).statusCode).toBe(404);
    expect(
      data<{ id: string }[]>(await call('otherCat', 'GET', STUDENT_EVENTS)).map((item) => item.id),
    ).not.toContain(event.id);

    const done = data<{
      registrationId: string;
      reference: string;
      status: string;
      event: { myRegistration: { slot: { id: string } | null } | null };
      slot: { id: string };
    }>(await select('a1', event.id, one.id), 201);
    expect(done).toMatchObject({ status: 'CONFIRMED', slot: { id: one.id } });
    expect(done.reference).toMatch(/^REG-/);
    expect(done.event.myRegistration?.slot?.id).toBe(one.id);
    expect(await notificationCount(studentIds.a1 ?? '')).toBeGreaterThanOrEqual(1);

    // Full slot, duplicate, ineligible, mode mismatch.
    const full = refused(await select('a2', event.id, one.id), 409, 'SLOT_FULL');
    expect(full.details?.[0]?.field).toBe('slotId');
    refused(await select('a1', event.id, three.id), 409, 'ALREADY_REGISTERED');
    const ineligible = refused(await select('suspended', event.id, three.id), 403, 'NOT_ELIGIBLE');
    expect(ineligible.details?.[0]?.issue).toMatch(/^ACCOUNT_INACTIVE:/);
    // A student without a category does not even see the event.
    expect((await select('pending', event.id, three.id)).statusCode).toBe(404);
    refused(
      await assign('portalA', event.id, three.id, [studentIds.a2 ?? '']),
      409,
      'ALLOCATION_MODE_MISMATCH',
    );
    expect((await select('a2', event.id, randomUUID())).statusCode).toBe(404);
    expect((await select('portalA', event.id, three.id)).statusCode).toBe(403);

    // An admin-assigned event refuses self-selection.
    const assigned = await scheduledEvent([5]);
    refused(
      await select('a3', assigned.event.id, assigned.slots[0]?.id ?? ''),
      409,
      'ALLOCATION_MODE_MISMATCH',
    );
  });

  it('refuses registration after the deadline, before it opens and for cancelled events', async () => {
    const { event, slots } = await scheduledEvent([5], { allocationMode: 'SELF_SELECT' });
    const slot = slots[0] as Slot;
    await setExam(event.id, { registration_closes_at: new Date(Date.now() - HOUR) });
    expect((await getEvent(event.id)).registrationState).toBe('CLOSED');
    refused(await select('a1', event.id, slot.id), 409, 'REGISTRATION_CLOSED');

    const later = await scheduledEvent([5], { allocationMode: 'ADMIN_ASSIGNED' });
    await setExam(later.event.id, {
      registration_opens_at: new Date(Date.now() + 2 * DAY),
    });
    expect((await getEvent(later.event.id)).registrationState).toBe('NOT_YET_OPEN');
    refused(
      await assign('portalA', later.event.id, later.slots[0]?.id ?? '', [studentIds.a1 ?? '']),
      409,
      'EVENT_NOT_OPEN',
    );
    // Closed registration also stops administrators and schools.
    await setExam(later.event.id, {
      registration_opens_at: null,
      registration_closes_at: new Date(Date.now() - HOUR),
    });
    refused(
      await assign('school1Admin', later.event.id, later.slots[0]?.id ?? '', [studentIds.a1 ?? '']),
      409,
      'REGISTRATION_CLOSED',
    );
    // A draft has no registration at all.
    const draft = await createEvent();
    refused(await select('a1', draft.id, randomUUID()), 404, 'NOT_FOUND');
  });

  it('never overbooks a slot under concurrent self-selection', async () => {
    const { event, slots } = await scheduledEvent([1], { allocationMode: 'SELF_SELECT' });
    const slot = slots[0] as Slot;
    const racers: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      const key = `racer${String(index)}`;
      await addStudent(key);
      racers.push(key);
    }
    const responses = await Promise.all(racers.map((key) => select(key, event.id, slot.id)));
    const statuses = responses.map((response) => response.statusCode).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409, 409]);
    for (const response of responses.filter((item) => item.statusCode === 409)) {
      expect(errorOf(response).code).toBe('SLOT_FULL');
    }
    const refreshed = await getEvent(event.id);
    expect(refreshed.slots[0]).toMatchObject({
      registeredCount: 1,
      remainingCapacity: 0,
      status: 'FULL',
    });
    expect(await assignmentsOf(event.id)).toHaveLength(1);
  });

  it('moves a registered student to another slot and notifies them', async () => {
    const { event, slots } = await scheduledEvent([1, 2]);
    const first = slots[0] as Slot;
    const second = slots[1] as Slot;
    await assign('portalA', event.id, first.id, [studentIds.a1 ?? '']);
    await assign('portalA', event.id, second.id, [studentIds.a2 ?? '']);
    const rows = await assignmentsOf(event.id);
    const a1 = rows.find((row) => row.student.id === studentIds.a1);
    const a2 = rows.find((row) => row.student.id === studentIds.a2);

    const before = await notificationCount(studentIds.a1 ?? '');
    const moved = data<{
      registration: Assignment;
      slot: Slot;
      notifications: { students: number };
    }>(
      await call(
        'portalA',
        'POST',
        `${EVENTS}/${event.id}/assignments/${a1?.registrationId ?? ''}/move`,
        {
          slotId: second.id,
        },
      ),
    );
    expect(moved.registration.slot?.id).toBe(second.id);
    expect(moved.slot).toMatchObject({ registeredCount: 2, status: 'FULL' });
    expect(moved.notifications.students).toBe(1);
    expect(await notificationCount(studentIds.a1 ?? '')).toBe(before + 1);

    refused(
      await call(
        'portalA',
        'POST',
        `${EVENTS}/${event.id}/assignments/${a1?.registrationId ?? ''}/move`,
        {
          slotId: second.id,
        },
      ),
      409,
      'ALREADY_ASSIGNED',
    );
    // The first slot (capacity 1) is taken by another student: moving into it is refused.
    await assign('portalA', event.id, first.id, [studentIds.a3 ?? '']);
    refused(
      await call(
        'portalA',
        'POST',
        `${EVENTS}/${event.id}/assignments/${a2?.registrationId ?? ''}/move`,
        {
          slotId: first.id,
        },
      ),
      409,
      'SLOT_FULL',
    );
    expect(
      (
        await call('portalA', 'POST', `${EVENTS}/${event.id}/assignments/${randomUUID()}/move`, {
          slotId: first.id,
        })
      ).statusCode,
    ).toBe(404);
    const history = data<{ kind: string }[]>(
      await call('portalA', 'GET', `${EVENTS}/${event.id}/history`),
    );
    expect(history[0]?.kind).toBe('SLOT_CHANGED');
  });

  it('previews, refuses and applies a reschedule and reports what it queued', async () => {
    const { event, slots } = await scheduledEvent([5, 5]);
    await assign('portalA', event.id, slots[0]?.id ?? '', [studentIds.a1 ?? '']);
    await assign('portalA', event.id, slots[1]?.id ?? '', [studentIds.b1 ?? '']);
    const current = await getEvent(event.id);
    const start = new Date(current.startsAt).getTime();
    const newStart = new Date(start + 2 * DAY);

    // Preview: nothing is written.
    const preview = data<{
      applied: boolean;
      valid: boolean;
      impact: {
        slotCount: number;
        shiftedSlotCount: number;
        affectedStudents: number;
        affectedSchools: number;
        conflicts: { slotId: string }[];
      };
      notifications: unknown;
    }>(
      await call('portalA', 'POST', `${EVENTS}/${event.id}/reschedule`, {
        startsAt: newStart.toISOString(),
        endsAt: new Date(newStart.getTime() + 9 * HOUR).toISOString(),
        slotHandling: 'KEEP',
        reason: 'Venue change',
        expectedUpdatedAt: current.updatedAt,
        preview: true,
      }),
    );
    expect(preview).toMatchObject({ applied: false, valid: false, notifications: null });
    expect(preview.impact).toMatchObject({ slotCount: 2, affectedStudents: 2, affectedSchools: 2 });
    expect(preview.impact.conflicts).toHaveLength(2);
    expect((await getEvent(event.id)).startsAt).toBe(current.startsAt);

    // KEEP with conflicting slots is refused and nothing changes.
    const conflict = refused(
      await call('portalA', 'POST', `${EVENTS}/${event.id}/reschedule`, {
        startsAt: newStart.toISOString(),
        endsAt: new Date(newStart.getTime() + 9 * HOUR).toISOString(),
        slotHandling: 'KEEP',
        reason: 'Venue change',
        expectedUpdatedAt: current.updatedAt,
      }),
      409,
      'RESCHEDULE_CONFLICTS_WITH_SLOTS',
    );
    expect(conflict.details).toHaveLength(2);
    expect(conflict.details?.[0]?.field).toMatch(/^slots\./);
    expect((await getEvent(event.id)).startsAt).toBe(current.startsAt);

    // Validation and stale checks.
    expect(
      (
        await call('portalA', 'POST', `${EVENTS}/${event.id}/reschedule`, {
          startsAt: newStart.toISOString(),
          endsAt: new Date(newStart.getTime() - HOUR).toISOString(),
          slotHandling: 'SHIFT',
          reason: 'x',
          expectedUpdatedAt: current.updatedAt,
        })
      ).statusCode,
    ).toBe(400);
    refused(
      await call('portalA', 'POST', `${EVENTS}/${event.id}/reschedule`, {
        startsAt: newStart.toISOString(),
        slotHandling: 'SHIFT',
        reason: 'x',
        expectedUpdatedAt: new Date(0).toISOString(),
      }),
      409,
      'CONFLICT',
    );

    // SHIFT moves the window and the slots together.
    const a1Before = await notificationCount(studentIds.a1 ?? '');
    const applied = data<{
      applied: boolean;
      valid: boolean;
      event: Event;
      impact: { shiftedSlotCount: number };
      notifications: { students: number; schools: number };
    }>(
      await call('portalA', 'POST', `${EVENTS}/${event.id}/reschedule`, {
        startsAt: newStart.toISOString(),
        endsAt: new Date(newStart.getTime() + 9 * HOUR).toISOString(),
        slotHandling: 'SHIFT',
        reason: 'Venue change',
        expectedUpdatedAt: current.updatedAt,
      }),
    );
    expect(applied).toMatchObject({ applied: true, valid: true });
    expect(applied.impact.shiftedSlotCount).toBe(2);
    expect(applied.notifications).toEqual({ students: 2, schools: 2 });
    expect(new Date(applied.event.startsAt).getTime()).toBe(newStart.getTime());
    expect(applied.event.slots.map((slot) => new Date(slot.startsAt).getTime())).toEqual([
      newStart.getTime(),
      newStart.getTime() + 4 * HOUR,
    ]);
    expect(await notificationCount(studentIds.a1 ?? '')).toBe(a1Before + 1);
    // Students stay assigned to their slot.
    expect((await assignmentsOf(event.id)).every((row) => row.slot !== null)).toBe(true);

    const history = data<{ kind: string; reason: string | null; affectedStudents: number }[]>(
      await call('portalA', 'GET', `${EVENTS}/${event.id}/history`),
    );
    expect(history[0]).toMatchObject({
      kind: 'RESCHEDULED',
      reason: 'Venue change',
      affectedStudents: 2,
    });

    // A deadline-only change notifies without moving the window.
    const fresh = await getEvent(event.id);
    const deadline = data<{ notifications: { students: number } }>(
      await call('portalA', 'POST', `${EVENTS}/${event.id}/reschedule`, {
        registrationClosesAt: iso(6 * DAY),
        slotHandling: 'KEEP',
        reason: 'More time',
        expectedUpdatedAt: fresh.updatedAt,
      }),
    );
    expect(deadline.notifications.students).toBe(2);
  });

  it('cancels an event, blocks new registrations and keeps every record', async () => {
    const { event, slots } = await scheduledEvent([5]);
    const slot = slots[0] as Slot;
    await assign('portalA', event.id, slot.id, [studentIds.a1 ?? '', studentIds.a2 ?? '']);
    const current = await getEvent(event.id);
    const before = await notificationCount(studentIds.a1 ?? '');

    expect(
      (
        await call('portalA', 'POST', `${EVENTS}/${event.id}/cancel`, {
          reason: '',
          expectedUpdatedAt: current.updatedAt,
        })
      ).statusCode,
    ).toBe(400);
    const result = data<{ event: Event; notifications: { students: number; schools: number } }>(
      await call('portalA', 'POST', `${EVENTS}/${event.id}/cancel`, {
        reason: 'Weather',
        expectedUpdatedAt: current.updatedAt,
      }),
    );
    expect(result.event).toMatchObject({
      status: 'CANCELLED',
      phase: 'CANCELLED',
      registrationState: 'CANCELLED',
      registeredCount: 2,
    });
    expect(result.event.cancelledAt).not.toBeNull();
    expect(result.event.slots.every((item) => item.status === 'CANCELLED')).toBe(true);
    expect(result.event.allowedActions).toMatchObject({
      edit: false,
      reschedule: false,
      cancel: false,
      assign: false,
    });
    expect(result.notifications).toEqual({ students: 2, schools: 1 });
    expect(await notificationCount(studentIds.a1 ?? '')).toBe(before + 1);

    // Records stay; new registrations and changes are blocked.
    expect(await assignmentsOf(event.id)).toHaveLength(2);
    refused(
      await assign('portalA', event.id, slot.id, [studentIds.a3 ?? '']),
      409,
      'EVENT_CANCELLED',
    );
    refused(await select('a3', event.id, slot.id), 409, 'EVENT_CANCELLED');
    refused(
      await call('portalA', 'POST', `${EVENTS}/${event.id}/cancel`, {
        reason: 'Again',
        expectedUpdatedAt: result.event.updatedAt,
      }),
      409,
      'EVENT_LOCKED',
    );
    refused(
      await call('portalA', 'POST', `${EVENTS}/${event.id}/slots`, {
        startsAt: current.startsAt,
        endsAt: new Date(new Date(current.startsAt).getTime() + HOUR).toISOString(),
        capacity: 5,
      }),
      409,
      'EVENT_LOCKED',
    );
    // The registered student still sees the cancelled event; others in the category do not need to.
    const mine = data<{ id: string; registrationState: string; myRegistration: unknown }[]>(
      await call('a1', 'GET', STUDENT_EVENTS),
    ).find((item) => item.id === event.id);
    expect(mine).toMatchObject({ registrationState: 'CANCELLED' });
    expect(mine?.myRegistration).not.toBeNull();
    const history = data<{ kind: string }[]>(
      await call('portalA', 'GET', `${EVENTS}/${event.id}/history`),
    );
    expect(history[0]?.kind).toBe('CANCELLED');
  });

  it('lists events by phase, date range and category', async () => {
    const { event } = await scheduledEvent([2]);
    const open = data<Event[]>(
      await call('portalA', 'GET', `${EVENTS}?phase=REGISTRATION_OPEN&pageSize=100`),
    );
    expect(open.map((item) => item.id)).toContain(event.id);
    const range = data<Event[]>(
      await call(
        'portalA',
        'GET',
        `${EVENTS}?from=${encodeURIComponent(iso(9 * DAY))}&to=${encodeURIComponent(iso(11 * DAY))}&sort=name&pageSize=100`,
      ),
    );
    expect(range.map((item) => item.id)).toContain(event.id);
    expect((await call('portalA', 'GET', `${EVENTS}?sort=unknown`)).statusCode).toBe(400);
    expect(
      data<Event[]>(await call('portalA', 'GET', `${EVENTS}?categoryId=${otherCategoryId}`)),
    ).toEqual([]);
  });
});
