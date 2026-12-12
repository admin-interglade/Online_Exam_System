import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import { withTransaction } from '../../database/transaction.js';

import { SchedulingNotifier } from './exam-scheduling.notifier.js';
import {
  ExamSchedulingRepository,
  type LockedEvent,
  type StudentRow,
} from './exam-scheduling.repository.js';
import {
  derivePhase,
  type EligibilityReason,
  formatReference,
  newRegistrationStatus,
  reasonIssue,
  registrationStateOf,
  slotIssues,
  studentEligibility,
} from './exam-scheduling.rules.js';
import type {
  AssignBody,
  AssignmentItemDto,
  AssignResultDto,
  CreateSlotBody,
  EligibleStudentDto,
  EligibleStudentsQuery,
  ListAssignmentsQuery,
  MoveBody,
  MoveResultDto,
  SlotDto,
  UpdateSlotBody,
} from './exam-scheduling.schemas.js';
import {
  type Caller,
  callerOf,
  centralOf,
  isLive,
  type SchedulingDeps,
  toAssignmentItem,
  toSlotDto,
} from './exam-scheduling.shared.js';

const STALE = 'This slot was changed by someone else. Reload it to see the latest values.';

/** Why a booking cannot happen now, from the event's state. */
export function assertBookable(event: LockedEvent, now: Date): void {
  const phase = derivePhase(event, now);
  const state = registrationStateOf(event.status, phase);
  if (state === 'CANCELLED') throw new AppError('EVENT_CANCELLED');
  if (state === 'CLOSED') throw new AppError('REGISTRATION_CLOSED');
  if (state !== 'OPEN') throw new AppError('EVENT_NOT_OPEN');
}

/** Capacity check under the slot lock. `requested` more students must fit. */
export function assertRoom(
  slot: { capacity: number },
  registered: number,
  requested: number,
): void {
  if (registered + requested > slot.capacity) {
    throw new AppError('SLOT_FULL', {
      details: [
        { field: 'capacity', issue: String(slot.capacity) },
        { field: 'registeredCount', issue: String(registered) },
        { field: 'requested', issue: String(requested) },
      ],
    });
  }
}

const eligibilityOf = (student: StudentRow, event: LockedEvent) =>
  studentEligibility({
    userStatus: student.user_status,
    deactivated: student.deactivated_at !== null,
    studentCategoryId: student.category_id,
    categoryStatus: student.category_status,
    dateOfBirth: student.dob,
    eventCategoryId: event.category_id,
    eventAgeMin: event.age_min,
    eventAgeMax: event.age_max,
    eventStartsAt: event.starts_at,
  });

/**
 * Time slots and the assignment of students to them (ADR 0021). Every booking locks the slot
 * row and counts the registered students inside the transaction, so concurrent bookings can
 * never exceed the capacity.
 */
export class ExamSlotsService {
  constructor(private readonly deps: SchedulingDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private notifier(repository: ExamSchedulingRepository, db: ExamSchedulingRepositoryDb) {
    return new SchedulingNotifier(db, repository, this.deps.timeZone, () => this.now());
  }

  // --- slots ----------------------------------------------------------------------------------

  /** Slots can change while the event is a draft or scheduled and has not ended. */
  private assertEditable(event: LockedEvent, now: Date): void {
    const phase = derivePhase(event, now);
    const open = event.status === 'DRAFT' || (isLive(event.status) && phase !== 'COMPLETED');
    if (!open) {
      throw new AppError('EVENT_LOCKED', {
        message: 'Slots of a finished or cancelled exam event cannot be changed.',
      });
    }
  }

  async createSlot(principal: Principal, eventId: string, body: CreateSlotBody): Promise<SlotDto> {
    const caller = centralOf(principal);
    const now = this.now();
    const slot = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamSchedulingRepository(trx);
      const event = await repository.lockEvent(caller.organizationId, eventId, 'update');
      if (!event) throw AppError.notFound('exam event');
      this.assertEditable(event, now);
      const startsAt = new Date(body.startsAt);
      const endsAt = new Date(body.endsAt);
      const issues = slotIssues({
        startsAt,
        endsAt,
        capacity: body.capacity,
        eventStartsAt: event.starts_at,
        eventEndsAt: event.ends_at,
      });
      if (issues.length > 0) {
        throw AppError.validation(issues.map((i) => ({ field: i.field, issue: i.message })));
      }
      const id = await repository.insertSlot({
        organization_id: caller.organizationId,
        exam_id: eventId,
        label: body.label ?? null,
        starts_at: startsAt,
        ends_at: endsAt,
        capacity: body.capacity,
        created_by: caller.userId,
      });
      const created = await repository.findSlot(eventId, id);
      if (!created) throw AppError.notFound('exam slot');
      return toSlotDto(created);
    });
    await this.deps.audit.record({
      action: 'exam-events.slot.created',
      outcome: 'success',
      resource: { type: 'exam-slot', id: slot.id },
      metadata: { eventId, capacity: slot.capacity },
    });
    return slot;
  }

  async updateSlot(
    principal: Principal,
    eventId: string,
    slotId: string,
    body: UpdateSlotBody,
  ): Promise<SlotDto> {
    const caller = centralOf(principal);
    const now = this.now();
    const fields = Object.keys(body).filter((key) => key !== 'expectedUpdatedAt');
    const slot = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamSchedulingRepository(trx);
      const event = await repository.lockEvent(caller.organizationId, eventId, 'update');
      if (!event) throw AppError.notFound('exam event');
      this.assertEditable(event, now);
      const current = await repository.lockSlot(caller.organizationId, eventId, slotId);
      if (!current) throw AppError.notFound('exam slot');
      if (
        body.expectedUpdatedAt !== undefined &&
        new Date(body.expectedUpdatedAt).getTime() !== current.updated_at.getTime()
      ) {
        throw AppError.conflict(STALE);
      }
      if (current.status === 'CANCELLED') throw new AppError('SLOT_UNAVAILABLE');

      const startsAt = body.startsAt !== undefined ? new Date(body.startsAt) : current.starts_at;
      const endsAt = body.endsAt !== undefined ? new Date(body.endsAt) : current.ends_at;
      const capacity = body.capacity ?? current.capacity;
      const issues = slotIssues({
        startsAt,
        endsAt,
        capacity,
        eventStartsAt: event.starts_at,
        eventEndsAt: event.ends_at,
      });
      if (issues.length > 0) {
        throw AppError.validation(issues.map((i) => ({ field: i.field, issue: i.message })));
      }
      const registered = await repository.countRegistered(slotId);
      if (capacity < registered) {
        throw new AppError('SLOT_CAPACITY_BELOW_ASSIGNED', {
          details: [
            {
              field: 'capacity',
              issue: `${String(registered)} ${registered === 1 ? 'student is' : 'students are'} already assigned to this slot.`,
            },
          ],
        });
      }
      await repository.updateSlot(slotId, {
        ...(body.label !== undefined ? { label: body.label } : {}),
        starts_at: startsAt,
        ends_at: endsAt,
        capacity,
        updated_by: caller.userId,
      });

      const timesChanged =
        startsAt.getTime() !== current.starts_at.getTime() ||
        endsAt.getTime() !== current.ends_at.getTime();
      if (timesChanged && registered > 0) {
        const ids = await repository.registrationIdsOfSlot(slotId);
        const recipients = await repository.recipients(eventId, ids);
        const row = await repository.findEvent(caller.organizationId, eventId);
        if (row) {
          await this.notifier(repository, trx).notifyStudents({
            organizationId: caller.organizationId,
            event: {
              id: row.id,
              name: row.name,
              levelName: row.level_name,
              startsAt: row.starts_at,
              endsAt: row.ends_at,
              registrationClosesAt: row.registration_closes_at,
            },
            notice: 'SLOT_CHANGED',
            recipients,
            token: `${slotId}:${String(now.getTime())}`,
          });
        }
        await repository.insertChange({
          organization_id: caller.organizationId,
          exam_id: eventId,
          kind: 'SLOT_CHANGED',
          before: {
            slotId,
            startsAt: current.starts_at.toISOString(),
            endsAt: current.ends_at.toISOString(),
            capacity: current.capacity,
          },
          after: {
            slotId,
            startsAt: startsAt.toISOString(),
            endsAt: endsAt.toISOString(),
            capacity,
          },
          reason: null,
          affected_students: registered,
          changed_by: caller.userId,
        });
      }
      const fresh = await repository.findSlot(eventId, slotId);
      if (!fresh) throw AppError.notFound('exam slot');
      return toSlotDto(fresh);
    });
    await this.deps.audit.record({
      action: 'exam-events.slot.updated',
      outcome: 'success',
      resource: { type: 'exam-slot', id: slotId },
      metadata: { eventId, fields },
    });
    return slot;
  }

  async deleteSlot(principal: Principal, eventId: string, slotId: string): Promise<void> {
    const caller = centralOf(principal);
    const now = this.now();
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamSchedulingRepository(trx);
      const event = await repository.lockEvent(caller.organizationId, eventId, 'update');
      if (!event) throw AppError.notFound('exam event');
      this.assertEditable(event, now);
      const slot = await repository.lockSlot(caller.organizationId, eventId, slotId);
      if (!slot) throw AppError.notFound('exam slot');
      // Any registration that ever used the slot is history: the slot stays for the record.
      if ((await repository.countReferences(slotId)) > 0) {
        throw new AppError('SLOT_HAS_ASSIGNMENTS');
      }
      await repository.deleteSlot(slotId);
    });
    await this.deps.audit.record({
      action: 'exam-events.slot.deleted',
      outcome: 'success',
      resource: { type: 'exam-slot', id: slotId },
      metadata: { eventId },
    });
  }

  // --- candidates and assignments (read) ------------------------------------------------------

  private async readableEvent(
    repository: ExamSchedulingRepository,
    caller: Caller,
    eventId: string,
  ) {
    const event = await repository.findEvent(caller.organizationId, eventId);
    if (!event || (!caller.central && event.status === 'DRAFT')) {
      throw AppError.notFound('exam event');
    }
    return event;
  }

  async eligibleStudents(principal: Principal, eventId: string, query: EligibleStudentsQuery) {
    const caller = callerOf(principal);
    const repository = new ExamSchedulingRepository(this.deps.db);
    const event = await this.readableEvent(repository, caller, eventId);
    const { rows, total } = await repository.candidates(
      caller.organizationId,
      eventId,
      event.category_id,
      { schoolId: caller.central ? (query.schoolId ?? null) : caller.schoolId, q: query.q },
      toLimitOffset(query),
    );
    const locked = {
      category_id: event.category_id,
      age_min: event.age_min,
      age_max: event.age_max,
      starts_at: event.starts_at,
    } as LockedEvent;
    const items: EligibleStudentDto[] = rows.map((student) => {
      const base = eligibilityOf(student, locked);
      const assigned =
        student.registration_status !== null &&
        student.registration_status !== 'CANCELLED' &&
        student.slot_id !== null;
      const reason: EligibilityReason | null =
        base.reason ?? (assigned ? 'ALREADY_ASSIGNED' : null);
      return {
        studentId: student.student_id,
        fullName: student.full_name,
        grade: student.grade,
        school:
          student.school_id && student.school_name
            ? { id: student.school_id, name: student.school_name }
            : null,
        registration:
          student.registration_id && student.registration_status
            ? {
                registrationId: student.registration_id,
                status: student.registration_status,
                slotId: student.slot_id,
              }
            : null,
        eligibility: { eligible: reason === null, reason },
      };
    });
    return { items, pagination: buildPageMeta(query, total) };
  }

  async assignments(principal: Principal, eventId: string, query: ListAssignmentsQuery) {
    const caller = callerOf(principal);
    const repository = new ExamSchedulingRepository(this.deps.db);
    await this.readableEvent(repository, caller, eventId);
    const { rows, total } = await repository.assignments(
      caller.organizationId,
      eventId,
      {
        q: query.q,
        slotId: query.slotId,
        status: query.status,
        schoolId: caller.central ? (query.schoolId ?? null) : caller.schoolId,
      },
      query.sort,
      toLimitOffset(query),
    );
    return { items: rows.map(toAssignmentItem), pagination: buildPageMeta(query, total) };
  }

  // --- assign ---------------------------------------------------------------------------------

  async assign(
    principal: Principal,
    eventId: string,
    slotId: string,
    body: AssignBody,
  ): Promise<AssignResultDto> {
    const caller = callerOf(principal);
    const now = this.now();
    let result: AssignResultDto;
    try {
      result = await withTransaction(this.deps.db, async (trx) => {
        const repository = new ExamSchedulingRepository(trx);
        const event = await repository.lockEvent(caller.organizationId, eventId, 'share');
        if (!event || (!caller.central && event.status === 'DRAFT')) {
          throw AppError.notFound('exam event');
        }
        assertBookable(event, now);
        if (event.allocation_mode !== 'ADMIN_ASSIGNED') {
          throw new AppError('ALLOCATION_MODE_MISMATCH', {
            message: 'Students choose their own slot in this exam event.',
          });
        }
        const slot = await repository.lockSlot(caller.organizationId, eventId, slotId);
        if (!slot) throw AppError.notFound('exam slot');
        if (slot.status === 'CANCELLED') throw new AppError('SLOT_UNAVAILABLE');

        const students = await repository.studentsByIds(
          caller.organizationId,
          eventId,
          body.studentIds,
          caller.schoolId,
        );
        const byId = new Map(students.map((student) => [student.student_id, student]));
        const rejections: ErrorDetail[] = [];
        const plan: {
          student: StudentRow;
          existing: Awaited<ReturnType<typeof repository.findRegistration>>;
        }[] = [];
        for (const studentId of body.studentIds) {
          const student = byId.get(studentId);
          if (!student) {
            rejections.push({
              field: `studentIds.${studentId}`,
              issue: reasonIssue('OUT_OF_SCOPE'),
            });
            continue;
          }
          // Re-read the registration under a lock: a parallel booking of the same student.
          const existing = await repository.findRegistration(eventId, studentId);
          const base = eligibilityOf(student, event);
          const reason: EligibilityReason | null =
            base.reason ??
            (existing && existing.status !== 'CANCELLED' && existing.slot_id !== null
              ? 'ALREADY_ASSIGNED'
              : null);
          if (reason) {
            rejections.push({ field: `studentIds.${studentId}`, issue: reasonIssue(reason) });
          } else {
            plan.push({ student, existing });
          }
        }
        if (rejections.length > 0)
          throw new AppError('ASSIGNMENT_REJECTED', { details: rejections });

        const registered = await repository.countRegistered(slotId);
        assertRoom(slot, registered, plan.length);

        const via = caller.central ? 'ADMIN' : 'SCHOOL';
        const status = newRegistrationStatus(Number(event.fee_amount));
        const assigned: AssignResultDto['assigned'] = [];
        const registrationIds: string[] = [];
        for (const { student, existing } of plan) {
          let registrationId: string;
          if (existing) {
            registrationId = existing.id;
            await repository.bookRegistration(existing.id, {
              ...(existing.status === 'CANCELLED'
                ? {
                    status,
                    confirmed_at: status === 'CONFIRMED' ? now : null,
                    cancelled_at: null,
                    cancel_reason: null,
                  }
                : {}),
              slot_id: slotId,
              slot_assigned_at: now,
              slot_assigned_by: caller.userId,
              slot_assigned_via: via,
            });
          } else {
            registrationId = await repository.insertRegistration({
              organization_id: caller.organizationId,
              school_id: student.school_id,
              exam_id: eventId,
              student_id: student.student_id,
              status,
              confirmed_at: status === 'CONFIRMED' ? now : null,
              slot_id: slotId,
              slot_assigned_at: now,
              slot_assigned_by: caller.userId,
              slot_assigned_via: via,
            });
          }
          registrationIds.push(registrationId);
          assigned.push({
            registrationId,
            studentId: student.student_id,
            reference: formatReference(registrationId),
          });
        }

        const row = await repository.findEvent(caller.organizationId, eventId);
        if (!row) throw AppError.notFound('exam event');
        const recipients = await repository.recipients(eventId, registrationIds);
        const notifier = this.notifier(repository, trx);
        const notified = {
          id: row.id,
          name: row.name,
          levelName: row.level_name,
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          registrationClosesAt: row.registration_closes_at,
        };
        const students_ = await notifier.notifyStudents({
          organizationId: caller.organizationId,
          event: notified,
          notice: 'ASSIGNED',
          recipients,
          token: String(now.getTime()),
        });
        // A school admin assigning their own students needs no notice of it.
        const schools = caller.central
          ? await notifier.notifySchools({
              organizationId: caller.organizationId,
              event: notified,
              notice: 'ASSIGNED',
              recipients,
            })
          : 0;
        const fresh = await repository.findSlot(eventId, slotId);
        if (!fresh) throw AppError.notFound('exam slot');
        return {
          assigned,
          slot: toSlotDto(fresh),
          notifications: { students: students_, schools },
        };
      });
    } catch (error) {
      if (uniqueViolationConstraint(error) === 'uq_exam_registrations_exam_student') {
        throw new AppError('ALREADY_REGISTERED', {
          message: 'A student was registered at the same moment. Reload and try again.',
        });
      }
      throw error;
    }
    await this.deps.audit.record({
      action: 'exam-events.assignment.created',
      outcome: 'success',
      resource: { type: 'exam-slot', id: slotId },
      metadata: { eventId, students: result.assigned.length },
    });
    return result;
  }

  // --- move -----------------------------------------------------------------------------------

  async move(
    principal: Principal,
    eventId: string,
    registrationId: string,
    body: MoveBody,
  ): Promise<MoveResultDto> {
    const caller = centralOf(principal);
    const now = this.now();
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamSchedulingRepository(trx);
      const event = await repository.lockEvent(caller.organizationId, eventId, 'share');
      if (!event) throw AppError.notFound('exam event');
      const phase = derivePhase(event, now);
      if (phase === 'CANCELLED') throw new AppError('EVENT_CANCELLED');
      if (event.status === 'DRAFT') throw new AppError('EVENT_NOT_OPEN');
      if (
        !isLive(event.status) ||
        (event.starts_at && event.starts_at.getTime() <= now.getTime())
      ) {
        throw new AppError('EVENT_LOCKED', {
          message: 'Students can only be moved before the exam starts.',
        });
      }
      const registration = await repository.lockRegistration(
        caller.organizationId,
        eventId,
        registrationId,
      );
      if (!registration) throw AppError.notFound('registration');
      if (registration.status === 'CANCELLED') {
        throw AppError.conflict('This registration is cancelled and cannot be moved.');
      }
      const target = await repository.lockSlot(caller.organizationId, eventId, body.slotId);
      if (!target) throw AppError.notFound('exam slot');
      if (target.status === 'CANCELLED') throw new AppError('SLOT_UNAVAILABLE');
      if (registration.slot_id === body.slotId) {
        throw new AppError('ALREADY_ASSIGNED', {
          message: 'The student is already in this slot.',
        });
      }
      assertRoom(target, await repository.countRegistered(body.slotId), 1);

      await repository.bookRegistration(registrationId, {
        slot_id: body.slotId,
        slot_assigned_at: now,
        slot_assigned_by: caller.userId,
        slot_assigned_via: 'ADMIN',
      });
      await repository.insertChange({
        organization_id: caller.organizationId,
        exam_id: eventId,
        kind: 'SLOT_CHANGED',
        before: { registrationId, slotId: registration.slot_id },
        after: { registrationId, slotId: body.slotId },
        reason: null,
        affected_students: 1,
        changed_by: caller.userId,
      });
      const row = await repository.findEvent(caller.organizationId, eventId);
      if (!row) throw AppError.notFound('exam event');
      const recipients = await repository.recipients(eventId, [registrationId]);
      const students = await this.notifier(repository, trx).notifyStudents({
        organizationId: caller.organizationId,
        event: {
          id: row.id,
          name: row.name,
          levelName: row.level_name,
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          registrationClosesAt: row.registration_closes_at,
        },
        notice: 'SLOT_CHANGED',
        recipients,
        token: String(now.getTime()),
      });
      const fresh = await repository.findSlot(eventId, body.slotId);
      const page = await repository.assignments(
        caller.organizationId,
        eventId,
        { q: undefined, slotId: undefined, status: undefined, schoolId: null },
        [],
        { limit: 1, offset: 0 },
        registrationId,
      );
      const item: AssignmentItemDto | undefined = page.rows[0]
        ? toAssignmentItem(page.rows[0])
        : undefined;
      if (!fresh || !item) throw AppError.notFound('registration');
      return {
        registration: item,
        slot: toSlotDto(fresh),
        notifications: { students, schools: 0 },
      };
    });
    await this.deps.audit.record({
      action: 'exam-events.assignment.moved',
      outcome: 'success',
      resource: { type: 'exam-registration', id: registrationId },
      metadata: { eventId, slotId: body.slotId },
    });
    return result;
  }
}

type ExamSchedulingRepositoryDb = ConstructorParameters<typeof ExamSchedulingRepository>[0];
