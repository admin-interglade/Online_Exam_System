import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import { LevelEligibilityService } from '../level-eligibility/index.js';

import { SchedulingNotifier } from './exam-scheduling.notifier.js';
import {
  ExamSchedulingRepository,
  type LockedEvent,
  type RecipientRow,
  type TemplateVersionRow,
} from './exam-scheduling.repository.js';
import {
  ALLOCATION_MODES,
  derivePassMarks,
  derivePhase,
  generateEventCode,
  type Issue,
  PHASES,
  rescheduleImpact,
  scheduleIssues,
  SCHEDULING_LIMITS,
  windowIssues,
} from './exam-scheduling.rules.js';
import type {
  CancelBody,
  CancelResultDto,
  CreateEventBody,
  EventDetailDto,
  EventOptionsDto,
  HistoryItemDto,
  ListEventsQuery,
  RescheduleBody,
  RescheduleResultDto,
  UpdateEventBody,
} from './exam-scheduling.schemas.js';
import {
  type Caller,
  callerOf,
  centralOf,
  isLive,
  type SchedulingDeps,
  toEventDto,
  toSlotDto,
} from './exam-scheduling.shared.js';

const STALE =
  'This exam event was changed by someone else. Reload it to see the latest configuration.';

const toDetails = (issues: readonly Issue[]): ErrorDetail[] =>
  issues.map((issue) => ({ field: issue.field, issue: issue.message }));

const iso = (value: Date | null) => (value ? value.toISOString() : null);

const windowOf = (event: LockedEvent) => ({
  startsAt: iso(event.starts_at),
  endsAt: iso(event.ends_at),
  registrationOpensAt: iso(event.registration_opens_at),
  registrationClosesAt: iso(event.registration_closes_at),
});

/**
 * Exam events for Portal Admins and School Admins (ADR 0021): list, read, create, edit, schedule,
 * reschedule, cancel and the schedule-change history. An event is a row of `exams`. Slots and
 * assignments are in `ExamSlotsService`.
 */
export class ExamEventsService {
  constructor(private readonly deps: SchedulingDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private notifier(db: DbExecutor, repository: ExamSchedulingRepository) {
    return new SchedulingNotifier(db, repository, this.deps.timeZone, () => this.now());
  }

  // --- reads ----------------------------------------------------------------------------------

  async options(principal: Principal): Promise<EventOptionsDto> {
    const caller = callerOf(principal);
    const repository = new ExamSchedulingRepository(this.deps.db);
    const [categories, levels] = await Promise.all([
      repository.activeCategories(caller.organizationId),
      repository.activeLevels(caller.organizationId),
    ]);
    return {
      categories,
      levels,
      allocationModes: [...ALLOCATION_MODES],
      phases: [...PHASES],
      timeZone: this.deps.timeZone,
      limits: {
        maxSlotCapacity: SCHEDULING_LIMITS.maxSlotCapacity,
        maxAssignBatch: SCHEDULING_LIMITS.maxAssignBatch,
        maxReasonLength: SCHEDULING_LIMITS.maxReasonLength,
      },
    };
  }

  async list(principal: Principal, query: ListEventsQuery) {
    const caller = callerOf(principal);
    const now = this.now();
    const { rows, total } = await new ExamSchedulingRepository(this.deps.db).listEvents(
      caller.organizationId,
      { ...query, hideDrafts: !caller.central },
      query.sort,
      now,
      toLimitOffset(query),
    );
    return {
      items: rows.map((row) => toEventDto(row, caller, now)),
      pagination: buildPageMeta(query, total),
    };
  }

  /** The event with its slots; a school admin never sees a draft. */
  private async detail(
    repository: ExamSchedulingRepository,
    caller: Caller,
    id: string,
  ): Promise<EventDetailDto> {
    const row = await repository.findEvent(caller.organizationId, id);
    if (!row || (!caller.central && row.status === 'DRAFT')) throw AppError.notFound('exam event');
    const slots = await repository.slotsOf(id);
    return { ...toEventDto(row, caller, this.now()), slots: slots.map(toSlotDto) };
  }

  async get(principal: Principal, id: string): Promise<EventDetailDto> {
    const caller = callerOf(principal);
    return this.detail(new ExamSchedulingRepository(this.deps.db), caller, id);
  }

  async history(principal: Principal, id: string): Promise<HistoryItemDto[]> {
    const caller = callerOf(principal);
    const repository = new ExamSchedulingRepository(this.deps.db);
    const event = await repository.findEvent(caller.organizationId, id);
    if (!event || (!caller.central && event.status === 'DRAFT')) {
      throw AppError.notFound('exam event');
    }
    const rows = await repository.history(caller.organizationId, id);
    const object = (value: unknown): Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      changedAt: row.changed_at.toISOString(),
      reason: row.reason,
      affectedStudents: row.affected_students,
      before: object(row.before),
      after: object(row.after),
    }));
  }

  // --- create and edit ------------------------------------------------------------------------

  /** Template, category and level problems, as field errors. */
  private async referenceIssues(
    repository: ExamSchedulingRepository,
    organizationId: string,
    input: { categoryId: string; examLevelId: string; templateVersionId: string | null },
    check: { category: boolean; level: boolean; template: boolean },
  ): Promise<{ issues: Issue[]; version: TemplateVersionRow | null }> {
    const issues: Issue[] = [];
    if (check.category) {
      const category = await repository.findCategory(organizationId, input.categoryId);
      if (!category) issues.push({ field: 'categoryId', message: 'is not a known category' });
      else if (!category.is_active) {
        issues.push({
          field: 'categoryId',
          message: 'This category is inactive. Choose an active one.',
        });
      }
    }
    if (check.level) {
      const level = await repository.findLevel(organizationId, input.examLevelId);
      if (!level) issues.push({ field: 'examLevelId', message: 'is not a known exam level' });
      else if (!level.is_active) {
        issues.push({
          field: 'examLevelId',
          message: 'This level is inactive. Choose an active one.',
        });
      }
    }
    let version: TemplateVersionRow | null = null;
    if (check.template && input.templateVersionId !== null) {
      const found = await repository.findTemplateVersion(organizationId, input.templateVersionId);
      const field = 'templateVersionId';
      if (!found) issues.push({ field, message: 'is not a known template version' });
      else if (found.status !== 'PUBLISHED') {
        issues.push({
          field,
          message: 'Only a published template version can be used by an exam.',
        });
      } else if (found.template_type !== 'ACTUAL') {
        issues.push({
          field,
          message: 'A practice template cannot be used by an exam. Choose an actual template.',
        });
      } else if (
        found.category_id !== input.categoryId ||
        found.exam_level_id !== input.examLevelId
      ) {
        issues.push({ field, message: "The template's category and level must match the exam's." });
      } else {
        version = found;
      }
    }
    return { issues, version };
  }

  async create(principal: Principal, body: CreateEventBody): Promise<EventDetailDto> {
    const caller = centralOf(principal);
    const startsAt = new Date(body.startsAt);
    const window = {
      startsAt,
      endsAt: new Date(body.endsAt),
      registrationOpensAt: body.registrationOpensAt ? new Date(body.registrationOpensAt) : null,
      registrationClosesAt: new Date(body.registrationClosesAt),
    };
    const generated = body.code === undefined;
    for (let attempt = 0; ; attempt += 1) {
      const code = body.code ?? generateEventCode(startsAt);
      try {
        const created = await withTransaction(this.deps.db, async (trx) => {
          const repository = new ExamSchedulingRepository(trx);
          const { issues, version } = await this.referenceIssues(
            repository,
            caller.organizationId,
            body,
            { category: true, level: true, template: true },
          );
          issues.push(...windowIssues(window));
          if (issues.length > 0 || version === null) {
            throw AppError.validation(toDetails(issues));
          }
          const totalMarks = Number(version.total_marks);
          const id = await repository.insertEvent({
            organization_id: caller.organizationId,
            category_id: body.categoryId,
            exam_level_id: body.examLevelId,
            code,
            title: body.name,
            starts_at: window.startsAt,
            ends_at: window.endsAt,
            registration_opens_at: window.registrationOpensAt,
            registration_closes_at: window.registrationClosesAt,
            allocation_mode: body.allocationMode,
            duration_minutes: version.duration_minutes,
            total_marks: totalMarks,
            pass_marks: derivePassMarks(
              totalMarks,
              version.overall_pass_percentage === null
                ? null
                : Number(version.overall_pass_percentage),
            ),
            template_version_id: body.templateVersionId,
            created_by: caller.userId,
          });
          return this.detail(repository, caller, id);
        });
        await this.deps.audit.record({
          action: 'exam-events.event.created',
          outcome: 'success',
          resource: { type: 'exam', id: created.id },
          metadata: { code: created.code, templateVersionId: body.templateVersionId },
        });
        return created;
      } catch (error) {
        if (uniqueViolationConstraint(error) === 'uq_exams_organization_code') {
          if (generated && attempt < 4) continue;
          throw new AppError('CONFLICT', {
            message: 'Another exam already uses this code.',
            details: [{ field: 'code', issue: 'Another exam already uses this code.' }],
          });
        }
        throw error;
      }
    }
  }

  private async lock(
    repository: ExamSchedulingRepository,
    caller: Caller,
    id: string,
    expectedUpdatedAt: string | undefined,
    mode: 'update' | 'share' = 'update',
  ): Promise<LockedEvent> {
    const event = await repository.lockEvent(caller.organizationId, id, mode);
    if (!event) throw AppError.notFound('exam event');
    if (
      expectedUpdatedAt !== undefined &&
      new Date(expectedUpdatedAt).getTime() !== event.updated_at.getTime()
    ) {
      throw AppError.conflict(STALE);
    }
    return event;
  }

  private locked(message: string): AppError {
    return new AppError('EVENT_LOCKED', { message });
  }

  async update(principal: Principal, id: string, body: UpdateEventBody): Promise<EventDetailDto> {
    const caller = centralOf(principal);
    const now = this.now();
    const fields = Object.keys(body).filter((key) => key !== 'expectedUpdatedAt');
    const updated = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamSchedulingRepository(trx);
      const event = await this.lock(repository, caller, id, body.expectedUpdatedAt);
      const phase = derivePhase(event, now);
      if (event.status !== 'DRAFT') {
        const live = isLive(event.status) && phase !== 'COMPLETED';
        if (!live)
          throw this.locked('This exam event is finished or cancelled and cannot be edited.');
        if (fields.some((field) => field !== 'name')) {
          throw this.locked(
            'A scheduled exam event keeps its dates, template and allocation mode. Use reschedule to change the schedule; only the name can be edited.',
          );
        }
        await repository.updateEvent(caller.organizationId, id, {
          title: body.name ?? event.title,
          updated_by: caller.userId,
        });
        return this.detail(repository, caller, id);
      }

      const merged = {
        name: body.name ?? event.title,
        categoryId: body.categoryId ?? event.category_id,
        examLevelId: body.examLevelId ?? event.exam_level_id,
        templateVersionId:
          body.templateVersionId !== undefined ? body.templateVersionId : event.template_version_id,
        startsAt: body.startsAt !== undefined ? new Date(body.startsAt) : event.starts_at,
        endsAt: body.endsAt !== undefined ? new Date(body.endsAt) : event.ends_at,
        registrationOpensAt:
          body.registrationOpensAt !== undefined
            ? body.registrationOpensAt === null
              ? null
              : new Date(body.registrationOpensAt)
            : event.registration_opens_at,
        registrationClosesAt:
          body.registrationClosesAt !== undefined
            ? new Date(body.registrationClosesAt)
            : event.registration_closes_at,
        allocationMode: body.allocationMode ?? event.allocation_mode,
      };
      const templateChanged =
        body.templateVersionId !== undefined &&
        body.templateVersionId !== event.template_version_id;
      const categoryChanged = merged.categoryId !== event.category_id;
      const levelChanged = merged.examLevelId !== event.exam_level_id;
      const { issues, version } = await this.referenceIssues(
        repository,
        caller.organizationId,
        merged,
        {
          category: categoryChanged,
          level: levelChanged,
          template: templateChanged || categoryChanged || levelChanged,
        },
      );
      issues.push(...windowIssues(merged));
      if (issues.length > 0) throw AppError.validation(toDetails(issues));

      // Draft slots must still fit when the window moves.
      if (body.startsAt !== undefined || body.endsAt !== undefined) {
        const slots = await repository.slotsOf(id);
        const impact = rescheduleImpact({
          slots: slots.map((slot) => ({
            id: slot.id,
            startsAt: slot.starts_at,
            endsAt: slot.ends_at,
          })),
          oldStartsAt: event.starts_at,
          newStartsAt: merged.startsAt,
          newEndsAt: merged.endsAt,
          handling: 'KEEP',
        });
        if (impact.conflicts.length > 0) {
          throw new AppError('RESCHEDULE_CONFLICTS_WITH_SLOTS', {
            details: impact.conflicts.map((conflict) => ({
              field: `slots.${conflict.slotId}`,
              issue: conflict.reason,
            })),
          });
        }
      }

      const totals =
        templateChanged && version
          ? {
              duration_minutes: version.duration_minutes,
              total_marks: Number(version.total_marks),
              pass_marks: derivePassMarks(
                Number(version.total_marks),
                version.overall_pass_percentage === null
                  ? null
                  : Number(version.overall_pass_percentage),
              ),
            }
          : {};
      await repository.updateEvent(caller.organizationId, id, {
        title: merged.name,
        category_id: merged.categoryId,
        exam_level_id: merged.examLevelId,
        ...(merged.startsAt ? { starts_at: merged.startsAt } : {}),
        ...(merged.endsAt ? { ends_at: merged.endsAt } : {}),
        registration_opens_at: merged.registrationOpensAt,
        ...(merged.registrationClosesAt
          ? { registration_closes_at: merged.registrationClosesAt }
          : {}),
        allocation_mode: merged.allocationMode,
        ...(merged.templateVersionId ? { template_version_id: merged.templateVersionId } : {}),
        ...totals,
        updated_by: caller.userId,
      });
      return this.detail(repository, caller, id);
    });
    await this.deps.audit.record({
      action: 'exam-events.event.updated',
      outcome: 'success',
      resource: { type: 'exam', id },
      metadata: { fields },
    });
    return updated;
  }

  // --- schedule -------------------------------------------------------------------------------

  async schedule(principal: Principal, id: string, expectedUpdatedAt: string) {
    const caller = centralOf(principal);
    const now = this.now();
    const scheduled = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamSchedulingRepository(trx);
      const event = await this.lock(repository, caller, id, expectedUpdatedAt);
      if (event.status !== 'DRAFT') {
        throw this.locked('Only a draft exam event can be scheduled.');
      }
      const issues = scheduleIssues({
        window: {
          startsAt: event.starts_at,
          endsAt: event.ends_at,
          registrationOpensAt: event.registration_opens_at,
          registrationClosesAt: event.registration_closes_at,
        },
        hasTemplate: event.template_version_id !== null,
        allocationMode: event.allocation_mode,
        openSlotCount: await repository.openSlotCount(id),
        now,
      });
      if (issues.length > 0) {
        throw new AppError('EVENT_NOT_SCHEDULABLE', { details: toDetails(issues) });
      }
      await repository.updateEvent(caller.organizationId, id, {
        status: 'PUBLISHED',
        published_at: now,
        published_by: caller.userId,
        updated_by: caller.userId,
      });
      await repository.insertChange({
        organization_id: caller.organizationId,
        exam_id: id,
        kind: 'SCHEDULED',
        before: { status: 'DRAFT' },
        after: { status: 'PUBLISHED', ...windowOf(event) },
        reason: null,
        affected_students: 0,
        changed_by: caller.userId,
      });
      return this.detail(repository, caller, id);
    });
    await this.deps.audit.record({
      action: 'exam-events.event.scheduled',
      outcome: 'success',
      resource: { type: 'exam', id },
    });
    // An exam of Level 2 or higher that becomes visible invites the students who already qualified
    // for it (docs/level-eligibility-api.md). A failure is retried by the eligibility sweep.
    await new LevelEligibilityService({
      db: this.deps.db,
      audit: this.deps.audit,
      timeZone: this.deps.timeZone,
      ...(this.deps.now ? { now: this.deps.now } : {}),
    })
      .syncEligibilityForExam(caller.organizationId, id)
      .catch(() => undefined);
    return scheduled;
  }

  // --- reschedule -----------------------------------------------------------------------------

  async reschedule(
    principal: Principal,
    id: string,
    body: RescheduleBody,
  ): Promise<RescheduleResultDto> {
    const caller = centralOf(principal);
    const now = this.now();
    const preview = body.preview === true;
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamSchedulingRepository(trx);
      const event = await this.lock(
        repository,
        caller,
        id,
        body.expectedUpdatedAt,
        preview ? 'share' : 'update',
      );
      const phase = derivePhase(event, now);
      if (!isLive(event.status) || phase === 'COMPLETED') {
        throw this.locked(
          event.status === 'DRAFT'
            ? 'A draft exam event is edited, not rescheduled.'
            : 'Only a scheduled exam event that has not ended can be rescheduled.',
        );
      }

      const next = {
        startsAt: body.startsAt !== undefined ? new Date(body.startsAt) : event.starts_at,
        endsAt: body.endsAt !== undefined ? new Date(body.endsAt) : event.ends_at,
        registrationOpensAt:
          body.registrationOpensAt !== undefined
            ? body.registrationOpensAt === null
              ? null
              : new Date(body.registrationOpensAt)
            : event.registration_opens_at,
        registrationClosesAt:
          body.registrationClosesAt !== undefined
            ? new Date(body.registrationClosesAt)
            : event.registration_closes_at,
      };
      const issues = windowIssues(next);
      if (next.endsAt && next.endsAt.getTime() <= now.getTime()) {
        issues.push({ field: 'endsAt', message: 'The new end must be in the future.' });
      }
      const same = (a: Date | null, b: Date | null) =>
        (a?.getTime() ?? null) === (b?.getTime() ?? null);
      const windowChanged =
        !same(next.startsAt, event.starts_at) || !same(next.endsAt, event.ends_at);
      const deadlineChanged =
        !same(next.registrationClosesAt, event.registration_closes_at) ||
        !same(next.registrationOpensAt, event.registration_opens_at);
      if (!windowChanged && !deadlineChanged) {
        issues.push({ field: 'startsAt', message: 'Nothing changes: enter a different date.' });
      }
      if (issues.length > 0) throw AppError.validation(toDetails(issues));

      const slots = (await repository.slotsOf(id)).filter((slot) => slot.status === 'OPEN');
      const impact = rescheduleImpact({
        slots: slots.map((slot) => ({
          id: slot.id,
          startsAt: slot.starts_at,
          endsAt: slot.ends_at,
        })),
        oldStartsAt: event.starts_at,
        newStartsAt: next.startsAt,
        newEndsAt: next.endsAt,
        handling: body.slotHandling,
      });
      const affected = await repository.affectedCounts(id);
      const impactDto = {
        slotCount: slots.length,
        shiftedSlotCount: impact.shiftedSlotCount,
        affectedStudents: affected.students,
        affectedSchools: affected.schools,
        conflicts: impact.conflicts.map((conflict) => ({
          slotId: conflict.slotId,
          startsAt: conflict.startsAt.toISOString(),
          endsAt: conflict.endsAt.toISOString(),
          reason: conflict.reason,
        })),
      };

      if (preview) {
        return {
          applied: false,
          valid: impact.conflicts.length === 0,
          event: await this.detail(repository, caller, id),
          impact: impactDto,
          notifications: null,
        };
      }
      if (impact.conflicts.length > 0) {
        throw new AppError('RESCHEDULE_CONFLICTS_WITH_SLOTS', {
          details: impact.conflicts.map((conflict) => ({
            field: `slots.${conflict.slotId}`,
            issue: conflict.reason,
          })),
        });
      }

      const before = windowOf(event);
      await repository.updateEvent(caller.organizationId, id, {
        ...(next.startsAt ? { starts_at: next.startsAt } : {}),
        ...(next.endsAt ? { ends_at: next.endsAt } : {}),
        registration_opens_at: next.registrationOpensAt,
        ...(next.registrationClosesAt ? { registration_closes_at: next.registrationClosesAt } : {}),
        updated_by: caller.userId,
      });
      if (impact.shiftedSlotCount > 0) {
        for (const moved of impact.slots) {
          await repository.updateSlot(moved.id, {
            starts_at: moved.startsAt,
            ends_at: moved.endsAt,
            updated_by: caller.userId,
          });
        }
      }
      const after = {
        startsAt: iso(next.startsAt),
        endsAt: iso(next.endsAt),
        registrationOpensAt: iso(next.registrationOpensAt),
        registrationClosesAt: iso(next.registrationClosesAt),
      };
      await repository.insertChange({
        organization_id: caller.organizationId,
        exam_id: id,
        kind: 'RESCHEDULED',
        before: { ...before, slotHandling: body.slotHandling },
        after,
        reason: body.reason,
        affected_students: affected.students,
        changed_by: caller.userId,
      });

      const recipients = await repository.recipients(id);
      const notice = windowChanged ? 'RESCHEDULED' : 'DEADLINE_CHANGED';
      const notifications = await this.notify(trx, repository, caller, {
        eventId: id,
        recipients,
        notice,
        token: String(now.getTime()),
      });
      return {
        applied: true,
        valid: true,
        event: await this.detail(repository, caller, id),
        impact: impactDto,
        notifications,
      };
    });
    if (result.applied) {
      await this.deps.audit.record({
        action: 'exam-events.event.rescheduled',
        outcome: 'success',
        resource: { type: 'exam', id },
        metadata: {
          slotHandling: body.slotHandling,
          affectedStudents: result.impact.affectedStudents,
          queuedStudents: result.notifications?.students ?? 0,
        },
      });
    }
    return result;
  }

  /** Students and school admins of an event, from its current row (the change is already saved). */
  private async notify(
    trx: DbExecutor,
    repository: ExamSchedulingRepository,
    caller: Caller,
    input: {
      eventId: string;
      recipients: readonly RecipientRow[];
      notice: 'RESCHEDULED' | 'DEADLINE_CHANGED' | 'CANCELLED';
      token: string;
    },
  ) {
    const row = await repository.findEvent(caller.organizationId, input.eventId);
    if (!row) throw AppError.notFound('exam event');
    const notifier = this.notifier(trx, repository);
    const event = {
      id: row.id,
      name: row.name,
      levelName: row.level_name,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      registrationClosesAt: row.registration_closes_at,
    };
    const students = await notifier.notifyStudents({
      organizationId: caller.organizationId,
      event,
      notice: input.notice,
      recipients: input.recipients,
      token: input.token,
    });
    const schools = await notifier.notifySchools({
      organizationId: caller.organizationId,
      event,
      notice: input.notice,
      recipients: input.recipients,
    });
    return { students, schools };
  }

  // --- cancel ---------------------------------------------------------------------------------

  async cancel(principal: Principal, id: string, body: CancelBody): Promise<CancelResultDto> {
    const caller = centralOf(principal);
    const now = this.now();
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamSchedulingRepository(trx);
      const event = await this.lock(repository, caller, id, body.expectedUpdatedAt);
      const phase = derivePhase(event, now);
      if (event.status !== 'DRAFT' && (!isLive(event.status) || phase === 'COMPLETED')) {
        throw this.locked(
          event.status === 'CANCELLED'
            ? 'This exam event is already cancelled.'
            : 'A finished exam event cannot be cancelled.',
        );
      }
      const recipients = await repository.recipients(id);
      const affected = await repository.affectedCounts(id);
      await repository.updateEvent(caller.organizationId, id, {
        status: 'CANCELLED',
        cancelled_at: now,
        cancelled_by: caller.userId,
        cancel_reason: body.reason,
        updated_by: caller.userId,
      });
      await repository.cancelSlots(id, caller.userId);
      await repository.insertChange({
        organization_id: caller.organizationId,
        exam_id: id,
        kind: 'CANCELLED',
        before: { status: event.status, ...windowOf(event) },
        after: { status: 'CANCELLED' },
        reason: body.reason,
        affected_students: affected.students,
        changed_by: caller.userId,
      });
      // Registrations and slot assignments stay as they are: they are the record.
      const notifications = await this.notify(trx, repository, caller, {
        eventId: id,
        recipients,
        notice: 'CANCELLED',
        token: String(now.getTime()),
      });
      return { event: await this.detail(repository, caller, id), notifications };
    });
    await this.deps.audit.record({
      action: 'exam-events.event.cancelled',
      outcome: 'success',
      resource: { type: 'exam', id },
      metadata: {
        affectedStudents: result.notifications.students,
        queuedSchools: result.notifications.schools,
      },
    });
    return result;
  }
}
