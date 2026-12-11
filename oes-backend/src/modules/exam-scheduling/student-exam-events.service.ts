import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import { withTransaction } from '../../database/transaction.js';

import { SchedulingNotifier } from './exam-scheduling.notifier.js';
import {
  type EventRow,
  ExamSchedulingRepository,
  type StudentRegistrationRow,
  type StudentRow,
} from './exam-scheduling.repository.js';
import {
  type EligibilityReason,
  formatReference,
  newRegistrationStatus,
  reasonIssue,
  studentEligibility,
} from './exam-scheduling.rules.js';
import type {
  SelectionResultDto,
  SelectSlotBody,
  StudentEventDetailDto,
  StudentEventDto,
  StudentEventsQuery,
} from './exam-scheduling.schemas.js';
import {
  type SchedulingDeps,
  toStudentEventBase,
  toStudentRegistration,
  toStudentSlot,
} from './exam-scheduling.shared.js';
import { assertBookable } from './exam-slots.service.js';

function eligibilityFor(profile: StudentRow | undefined, event: EventRow) {
  if (!profile) return { eligible: false, reason: 'ACCOUNT_INACTIVE' as EligibilityReason };
  const base = studentEligibility({
    userStatus: profile.user_status,
    deactivated: profile.deactivated_at !== null,
    studentCategoryId: profile.category_id,
    categoryStatus: profile.category_status,
    dateOfBirth: profile.dob,
    eventCategoryId: event.category_id,
    eventAgeMin: event.age_min,
    eventAgeMax: event.age_max,
    eventStartsAt: event.starts_at,
  });
  return base;
}

/**
 * The student's side of exam scheduling (ADR 0021): the events they may see, their slots and
 * their own booking. The signed-in session decides whose registration this is; no student id is
 * ever sent. Viewing a slot never reserves it.
 */
export class StudentExamEventsService {
  constructor(private readonly deps: SchedulingDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private item(
    row: EventRow,
    profile: StudentRow | undefined,
    registration: StudentRegistrationRow | undefined,
  ): StudentEventDto {
    const mine = registration && registration.status !== 'CANCELLED' ? registration : undefined;
    const base = eligibilityFor(profile, row);
    const assigned = mine?.slot_id != null;
    const reason: EligibilityReason | null = base.reason ?? (assigned ? 'ALREADY_ASSIGNED' : null);
    return {
      ...toStudentEventBase(row, this.now()),
      eligibility: { eligible: reason === null, reason },
      myRegistration: registration ? toStudentRegistration(registration) : null,
    };
  }

  /**
   * A student's organization comes from their own profile: student sessions deliberately carry no
   * tenant scope (see `tenantFor`), so `requireTenant` would refuse every student.
   */
  private async organizationOf(
    repository: ExamSchedulingRepository,
    principal: Principal,
  ): Promise<string> {
    const organizationId = await repository.studentOrganization(principal.userId);
    if (!organizationId) throw AppError.forbidden();
    return organizationId;
  }

  async list(principal: Principal, query: StudentEventsQuery) {
    const repository = new ExamSchedulingRepository(this.deps.db);
    const organizationId = await this.organizationOf(repository, principal);
    const profile = await repository.studentById(organizationId, null, principal.userId);
    const { rows, total } = await repository.listStudentEvents(
      organizationId,
      { id: principal.userId, categoryId: profile?.category_id ?? null },
      this.now(),
      toLimitOffset(query),
    );
    const registrations = await repository.registrationsOfStudent(
      principal.userId,
      rows.map((row) => row.id),
    );
    const byExam = new Map(
      registrations.map((registration) => [registration.exam_id, registration]),
    );
    return {
      items: rows.map((row) => this.item(row, profile, byExam.get(row.id))),
      pagination: buildPageMeta(query, total),
    };
  }

  async get(principal: Principal, eventId: string): Promise<StudentEventDetailDto> {
    const repository = new ExamSchedulingRepository(this.deps.db);
    const organizationId = await this.organizationOf(repository, principal);
    const profile = await repository.studentById(organizationId, null, principal.userId);
    const { rows } = await repository.listStudentEvents(
      organizationId,
      { id: principal.userId, categoryId: profile?.category_id ?? null },
      this.now(),
      { limit: 1, offset: 0 },
      eventId,
    );
    const row = rows[0];
    if (!row) throw AppError.notFound('exam event');
    const [registrations, slots] = await Promise.all([
      repository.registrationsOfStudent(principal.userId, [eventId]),
      repository.slotsOf(eventId),
    ]);
    return { ...this.item(row, profile, registrations[0]), slots: slots.map(toStudentSlot) };
  }

  async select(
    principal: Principal,
    eventId: string,
    body: SelectSlotBody,
  ): Promise<SelectionResultDto> {
    const organizationId = await this.organizationOf(
      new ExamSchedulingRepository(this.deps.db),
      principal,
    );
    const now = this.now();
    let result: {
      registrationId: string;
      status: 'PENDING_PAYMENT' | 'CONFIRMED';
      confirmedAt: Date | null;
    };
    try {
      result = await withTransaction(this.deps.db, async (trx) => {
        const repository = new ExamSchedulingRepository(trx);
        const event = await repository.lockEvent(organizationId, eventId, 'share');
        const profile = await repository.studentById(organizationId, eventId, principal.userId);
        if (!event || !profile || event.status === 'DRAFT') throw AppError.notFound('exam event');
        const registered = profile.registration_id !== null;
        if (event.category_id !== profile.category_id && !registered) {
          throw AppError.notFound('exam event');
        }
        assertBookable(event, now);
        if (event.allocation_mode !== 'SELF_SELECT') {
          throw new AppError('ALLOCATION_MODE_MISMATCH', {
            message: 'Slots for this exam are assigned by your school or the organizers.',
          });
        }
        const base = studentEligibility({
          userStatus: profile.user_status,
          deactivated: profile.deactivated_at !== null,
          studentCategoryId: profile.category_id,
          categoryStatus: profile.category_status,
          dateOfBirth: profile.dob,
          eventCategoryId: event.category_id,
          eventAgeMin: event.age_min,
          eventAgeMax: event.age_max,
          eventStartsAt: event.starts_at,
        });
        if (base.reason) {
          throw new AppError('NOT_ELIGIBLE', {
            details: [{ field: 'student', issue: reasonIssue(base.reason) }],
          });
        }
        const slot = await repository.lockSlot(organizationId, eventId, body.slotId);
        if (!slot) throw AppError.notFound('exam slot');
        if (slot.status === 'CANCELLED') {
          throw new AppError('SLOT_UNAVAILABLE', {
            details: [{ field: 'slotId', issue: 'This slot is no longer available.' }],
          });
        }
        const existing = await repository.findRegistration(eventId, principal.userId);
        if (existing && existing.status !== 'CANCELLED' && existing.slot_id !== null) {
          throw new AppError('ALREADY_REGISTERED');
        }
        const filled = await repository.countRegistered(body.slotId);
        if (filled + 1 > slot.capacity) {
          throw new AppError('SLOT_FULL', {
            details: [{ field: 'slotId', issue: 'This slot is full. Choose another slot.' }],
          });
        }

        const status =
          existing?.status === 'PENDING_PAYMENT' || existing?.status === 'CONFIRMED'
            ? existing.status
            : newRegistrationStatus(Number(event.fee_amount));
        let registrationId: string;
        let confirmedAt: Date | null = status === 'CONFIRMED' ? now : null;
        if (existing) {
          registrationId = existing.id;
          if (existing.status !== 'CANCELLED') confirmedAt = existing.confirmed_at;
          await repository.bookRegistration(existing.id, {
            ...(existing.status === 'CANCELLED'
              ? { status, confirmed_at: confirmedAt, cancelled_at: null, cancel_reason: null }
              : {}),
            slot_id: body.slotId,
            slot_assigned_at: now,
            slot_assigned_by: principal.userId,
            slot_assigned_via: 'STUDENT',
          });
        } else {
          registrationId = await repository.insertRegistration({
            organization_id: organizationId,
            school_id: profile.school_id,
            exam_id: eventId,
            student_id: principal.userId,
            status: status === 'PENDING_PAYMENT' ? 'PENDING_PAYMENT' : 'CONFIRMED',
            confirmed_at: confirmedAt,
            slot_id: body.slotId,
            slot_assigned_at: now,
            slot_assigned_by: principal.userId,
            slot_assigned_via: 'STUDENT',
          });
        }

        const row = await repository.findEvent(organizationId, eventId);
        if (!row) throw AppError.notFound('exam event');
        await new SchedulingNotifier(trx, repository, this.deps.timeZone, () => now).notifyStudents(
          {
            organizationId,
            event: {
              id: row.id,
              name: row.name,
              levelName: row.level_name,
              startsAt: row.starts_at,
              endsAt: row.ends_at,
              registrationClosesAt: row.registration_closes_at,
            },
            notice: 'ASSIGNED',
            recipients: await repository.recipients(eventId, [registrationId]),
            token: String(now.getTime()),
          },
        );
        return {
          registrationId,
          status:
            status === 'PENDING_PAYMENT' ? ('PENDING_PAYMENT' as const) : ('CONFIRMED' as const),
          confirmedAt,
        };
      });
    } catch (error) {
      if (uniqueViolationConstraint(error) === 'uq_exam_registrations_exam_student') {
        throw new AppError('ALREADY_REGISTERED');
      }
      throw error;
    }

    await this.deps.audit.record({
      action: 'exam-events.registration.self-selected',
      outcome: 'success',
      resource: { type: 'exam-registration', id: result.registrationId },
      metadata: { eventId, slotId: body.slotId },
    });
    const repository = new ExamSchedulingRepository(this.deps.db);
    const detail = await this.get(principal, eventId);
    const slot = await repository.findSlot(eventId, body.slotId);
    if (!slot) throw AppError.notFound('exam slot');
    const { slots: _slots, ...event } = detail;
    return {
      registrationId: result.registrationId,
      reference: formatReference(result.registrationId),
      status: result.status,
      confirmedAt: result.confirmedAt ? result.confirmedAt.toISOString() : null,
      event,
      slot: toStudentSlot(slot),
    };
  }
}
