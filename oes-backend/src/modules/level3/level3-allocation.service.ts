import { AppError, isAppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import { LevelEligibilityRepository } from '../level-eligibility/level-eligibility.repository.js';

import { Level3Notifier } from './level3.notifier.js';
import { type AllocationRow, Level3Repository, type PlanSlotRow } from './level3.repository.js';
import {
  candidateSlots,
  formatRollNumber,
  type PlanSlot,
  type PlanStudent,
} from './level3.rules.js';
import type {
  AllocationQuery,
  AutoAllocateBody,
  ManualAllocateBody,
  ReallocateBody,
} from './level3.schemas.js';
import {
  callerOf,
  centralOf,
  clock,
  iso,
  type Level3Deps,
  level3Exam,
  record,
} from './level3.shared.js';
import { reissueAdmitCard } from './level3-admit-card.service.js';

export function allocationDto(row: AllocationRow) {
  return {
    id: row.id,
    studentId: row.student_id,
    studentName: row.student_name,
    schoolName: row.school_name,
    city: row.school_city,
    rollNumber: row.roll_number,
    venueId: row.venue_id,
    venueName: row.venue_name,
    examDate: row.exam_date,
    slotId: row.slot_id,
    startTime: row.start_time,
    endTime: row.end_time,
    reportingTime: row.reporting_time,
    attendanceStatus: row.attendance_status,
    confirmedAt: iso(row.confirmed_at),
    admitCardStatus: row.card_status,
    allocationStatus: row.allocation_status,
  };
}

const slotLabel = (row: AllocationRow) =>
  `${row.venue_name}, ${row.exam_date}, reporting ${row.reporting_time}, exam ${row.start_time} - ${row.end_time}`;

/**
 * Venue and slot allocation (docs/level3-api.md, decisions 6 to 8). Capacity is enforced inside
 * the transaction under the venue and slot row locks (always taken venue first, in id order), so
 * concurrent allocations never exceed it, and the partial unique index guarantees one active
 * allocation per student and exam.
 */
export class Level3AllocationService {
  private readonly notifier: Level3Notifier;

  constructor(private readonly deps: Level3Deps) {
    this.notifier = new Level3Notifier(deps.db, deps.logger);
  }

  // ==========================================================================================
  // One allocation (shared by manual and automatic allocation)
  // ==========================================================================================

  private async allocateInside(
    trx: DbExecutor,
    input: {
      organizationId: string;
      examId: string;
      studentId: string;
      venueId: string;
      slotId: string;
      by: string | null;
      via: 'ADMIN' | 'AUTO';
      shortlistId: string | null;
      schoolId: string | null;
    },
  ): Promise<string> {
    const repository = new Level3Repository(trx);
    const venue = await repository.lockVenue(input.venueId);
    const slotBefore = await repository.slotById(input.slotId);
    if (
      !slotBefore ||
      slotBefore.venue_id !== input.venueId ||
      slotBefore.exam_id !== input.examId
    ) {
      throw AppError.validation([
        { field: 'slotId', issue: 'The slot does not belong to this venue.' },
      ]);
    }
    const slot = await repository.lockSlot(input.slotId);
    if (venue.status !== 'ACTIVE') throw new AppError('VENUE_INACTIVE');
    if (slot.status !== 'ACTIVE') throw new AppError('SLOT_UNAVAILABLE');
    if (await repository.activeAllocationOf(input.examId, input.studentId)) {
      throw new AppError('ALREADY_ASSIGNED', {
        message: 'The student already has a venue and slot for this exam.',
      });
    }
    if (
      (await repository.slotAllocatedCount(input.slotId)) >= slot.capacity ||
      (await repository.venueAllocatedCount(input.venueId)) >= venue.capacity
    ) {
      throw new AppError('SLOT_FULL');
    }
    const roll = formatRollNumber(await repository.nextRollSequence(input.examId));
    try {
      const id = await repository.insertAllocation({
        organizationId: input.organizationId,
        examId: input.examId,
        studentId: input.studentId,
        shortlistId: input.shortlistId,
        schoolId: input.schoolId,
        venueId: input.venueId,
        slotId: input.slotId,
        rollNumber: roll,
        allocatedBy: input.by,
        via: input.via,
      });
      await repository.insertHistory({
        allocationId: id,
        action: 'ALLOCATED',
        previousVenueId: null,
        previousSlotId: null,
        newVenueId: input.venueId,
        newSlotId: input.slotId,
        reason: null,
        changedBy: input.by,
      });
      return id;
    } catch (error) {
      if (uniqueViolationConstraint(error) !== null) {
        throw new AppError('ALREADY_ASSIGNED', {
          message: 'The student already has a venue and slot for this exam.',
        });
      }
      throw error;
    }
  }

  private async assertShortlisted(trx: DbExecutor, examId: string, studentId: string) {
    const repository = new Level3Repository(trx);
    const shortlist = await repository.shortlistOf(examId, studentId);
    if (shortlist?.shortlist_status !== 'SHORTLISTED') {
      throw new AppError('NOT_ELIGIBLE', {
        message: 'The student is not shortlisted for Level 3.',
      });
    }
    const eligibility = await new LevelEligibilityRepository(trx).findForStudentAndExam(
      studentId,
      examId,
    );
    if (!eligibility || eligibility.status === 'NOT_ELIGIBLE') {
      throw new AppError('NOT_ELIGIBLE', { message: 'The student is not eligible for Level 3.' });
    }
    return shortlist;
  }

  // ==========================================================================================
  // Manual
  // ==========================================================================================

  async allocate(principal: Principal, body: ManualAllocateBody) {
    const caller = centralOf(principal);
    const allocationId = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      await level3Exam(repository, caller.organizationId, body.examId);
      const shortlist = await this.assertShortlisted(trx, body.examId, body.studentId);
      return this.allocateInside(trx, {
        organizationId: caller.organizationId,
        examId: body.examId,
        studentId: body.studentId,
        venueId: body.venueId,
        slotId: body.slotId,
        by: caller.userId,
        via: 'ADMIN',
        shortlistId: shortlist.id,
        schoolId: shortlist.school_id,
      });
    });
    const allocation = await new Level3Repository(this.deps.db).allocation(allocationId);
    if (!allocation) throw AppError.notFound('allocation');
    await record(this.deps, {
      action: 'level3.allocation.created',
      outcome: 'success',
      resource: { type: 'level3-allocation', id: allocationId },
      metadata: { examId: body.examId, studentId: body.studentId, slotId: body.slotId },
    });
    await this.announceAllocated([allocation]);
    return allocationDto(allocation);
  }

  // ==========================================================================================
  // Automatic
  // ==========================================================================================

  async autoAllocate(principal: Principal, body: AutoAllocateBody) {
    const caller = centralOf(principal);
    const repository = new Level3Repository(this.deps.db);
    const exam = await level3Exam(repository, caller.organizationId, body.examId);
    const students = await repository.shortlistedStudents(exam.id, body.studentIds);
    const slotRows = await repository.planSlots(exam.id, body.venueIds);
    const slots = await this.planSlots(repository, slotRows);

    let allocated = 0;
    let pending = 0;
    const failures: { studentId: string; reason: string }[] = [];
    const created: string[] = [];
    for (const student of students) {
      const person: PlanStudent = {
        studentId: student.student_id,
        schoolId: student.school_id,
        city: student.city,
        state: student.state,
        address: student.address,
      };
      let placed = false;
      for (const slot of candidateSlots(body.allocationStrategy, person, slots)) {
        try {
          const id = await withTransaction(this.deps.db, (trx) =>
            this.allocateInside(trx, {
              organizationId: caller.organizationId,
              examId: exam.id,
              studentId: student.student_id,
              venueId: slot.venueId,
              slotId: slot.slotId,
              by: caller.userId,
              via: 'AUTO',
              shortlistId: student.shortlist_id,
              schoolId: student.school_id,
            }),
          );
          created.push(id);
          allocated += 1;
          placed = true;
          this.countIn(slots, slot, student.school_id);
          break;
        } catch (error) {
          if (isAppError(error) && error.code === 'SLOT_FULL') {
            // Another request filled it meanwhile: never offer it again in this run.
            slot.allocated = slot.capacity;
            continue;
          }
          if (isAppError(error) && error.code === 'ALREADY_ASSIGNED') {
            placed = true;
            break;
          }
          failures.push({
            studentId: student.student_id,
            reason: isAppError(error) ? error.message : 'The student could not be allocated.',
          });
          placed = true;
          break;
        }
      }
      if (!placed) pending += 1;
    }

    await record(this.deps, {
      action: 'level3.allocation.auto',
      outcome: 'success',
      resource: { type: 'exam', id: exam.id },
      metadata: {
        strategy: body.allocationStrategy,
        allocated,
        pending,
        failed: failures.length,
      },
    });
    const rows: AllocationRow[] = [];
    for (const id of created) {
      const row = await repository.allocation(id);
      if (row) rows.push(row);
    }
    await this.announceAllocated(rows);
    return { allocated, pendingAllocation: pending, failed: failures.length, failures };
  }

  private async planSlots(repository: Level3Repository, rows: PlanSlotRow[]): Promise<PlanSlot[]> {
    const schools = await repository.slotSchools(rows.map((row) => row.slot_id));
    return rows.map((row) => ({
      slotId: row.slot_id,
      venueId: row.venue_id,
      venueCity: row.city,
      venueState: row.state,
      examDate: row.exam_date,
      startTime: row.start_time,
      venueName: row.venue_name,
      capacity: row.capacity,
      allocated: row.allocated,
      venueCapacity: row.venue_capacity,
      venueAllocated: row.venue_allocated,
      schools: new Map(
        schools
          .filter((item) => item.slot_id === row.slot_id)
          .map((item) => [item.school_id, item.n]),
      ),
    }));
  }

  /** Updates the planner's live counts after one placement. */
  private countIn(slots: PlanSlot[], slot: PlanSlot, schoolId: string | null): void {
    slot.allocated += 1;
    if (schoolId) slot.schools.set(schoolId, (slot.schools.get(schoolId) ?? 0) + 1);
    for (const other of slots) {
      if (other.venueId === slot.venueId) other.venueAllocated += 1;
    }
  }

  // ==========================================================================================
  // Listing, history
  // ==========================================================================================

  async list(principal: Principal, query: AllocationQuery) {
    const caller = callerOf(principal);
    const repository = new Level3Repository(this.deps.db);
    await level3Exam(repository, caller.organizationId, query.examId);
    const { limit, offset } = toLimitOffset(query);
    const page = await repository.listAllocations(query.examId, {
      schoolId: caller.schoolId,
      venueId: query.venueId,
      slotId: query.slotId,
      search: query.search,
      attendanceStatus: query.attendanceStatus,
      admitCardStatus: query.admitCardStatus,
      limit,
      offset,
    });
    const shortlisted = await repository.shortlistCounts(query.examId, caller.schoolId);
    return {
      items: page.rows.map(allocationDto),
      pagination: buildPageMeta(query, page.total),
      summary: {
        allocated: page.total,
        unallocated: Math.max(shortlisted.shortlisted - page.total, 0),
        confirmed: page.confirmed,
      },
    };
  }

  async history(principal: Principal, allocationId: string) {
    const caller = callerOf(principal);
    const repository = new Level3Repository(this.deps.db);
    const allocation = await repository.allocation(allocationId);
    if (
      !allocation ||
      allocation.organization_id !== caller.organizationId ||
      (caller.schoolId && allocation.school_id !== caller.schoolId)
    ) {
      throw AppError.notFound('allocation');
    }
    return (await repository.history(allocationId)).map((row) => ({
      action: row.action,
      previousVenue: row.previous_venue,
      previousSlot: row.previous_slot,
      newVenue: row.new_venue,
      newSlot: row.new_slot,
      reason: row.reason,
      changedBy: row.changed_by,
      changedAt: row.changed_at.toISOString(),
    }));
  }

  // ==========================================================================================
  // Reallocation and cancellation
  // ==========================================================================================

  async reallocate(principal: Principal, allocationId: string, body: ReallocateBody) {
    const caller = centralOf(principal);
    const now = clock(this.deps);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      const locked = await repository.lockAllocation(allocationId);
      if (locked?.organization_id !== caller.organizationId) throw AppError.notFound('allocation');
      if (locked.allocation_status !== 'ACTIVE') {
        throw AppError.conflict('This allocation has been cancelled.');
      }
      if (locked.slot_id === body.slotId) {
        throw AppError.validation([
          { field: 'slotId', issue: 'The student is already in this slot.' },
        ]);
      }
      const target = await repository.slotById(body.slotId);
      if (target?.venue_id !== body.venueId || target.exam_id !== locked.exam_id) {
        throw AppError.validation([
          { field: 'slotId', issue: 'The slot does not belong to this venue.' },
        ]);
      }
      // Venues first, then slots, each in id order: concurrent moves never deadlock.
      const venueIds = [...new Set([locked.venue_id, body.venueId])].sort();
      const venues = new Map<string, Awaited<ReturnType<Level3Repository['lockVenue']>>>();
      for (const id of venueIds) venues.set(id, await repository.lockVenue(id));
      const slotIds = [locked.slot_id, body.slotId].sort();
      const lockedSlots = new Map<string, Awaited<ReturnType<Level3Repository['lockSlot']>>>();
      for (const id of slotIds) lockedSlots.set(id, await repository.lockSlot(id));
      const venue = venues.get(body.venueId);
      const slot = lockedSlots.get(body.slotId);
      if (venue?.status !== 'ACTIVE') throw new AppError('VENUE_INACTIVE');
      if (slot?.status !== 'ACTIVE') throw new AppError('SLOT_UNAVAILABLE');
      const sameVenue = locked.venue_id === body.venueId;
      const venueCount = await repository.venueAllocatedCount(body.venueId);
      if (
        (await repository.slotAllocatedCount(body.slotId)) >= slot.capacity ||
        (!sameVenue && venueCount >= venue.capacity)
      ) {
        throw new AppError('SLOT_FULL');
      }
      await repository.moveAllocation(allocationId, body.venueId, body.slotId);
      await repository.insertHistory({
        allocationId,
        action: 'REALLOCATED',
        previousVenueId: locked.venue_id,
        previousSlotId: locked.slot_id,
        newVenueId: body.venueId,
        newSlotId: body.slotId,
        reason: body.reason,
        changedBy: caller.userId,
      });
      const row = await repository.allocation(allocationId);
      if (!row) throw AppError.notFound('allocation');
      const card = await reissueAdmitCard(trx, row, now);
      return { row, card };
    });
    await record(this.deps, {
      action: 'level3.allocation.reallocated',
      outcome: 'success',
      resource: { type: 'level3-allocation', id: allocationId },
      metadata: { venueId: body.venueId, slotId: body.slotId, reason: body.reason },
    });
    await this.announceChanged(
      outcome.row,
      `Your Level 3 venue or slot changed: ${slotLabel(outcome.row)}.`,
    );
    return allocationDto(outcome.row);
  }

  async cancel(principal: Principal, allocationId: string, reason: string) {
    const caller = centralOf(principal);
    const now = clock(this.deps);
    const row = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      const locked = await repository.lockAllocation(allocationId);
      if (locked?.organization_id !== caller.organizationId) throw AppError.notFound('allocation');
      if (locked.allocation_status !== 'ACTIVE') {
        throw AppError.conflict('This allocation has already been cancelled.');
      }
      const before = await repository.allocation(allocationId);
      if (!before) throw AppError.notFound('allocation');
      await repository.cancelAllocationRow(allocationId, reason, now);
      await repository.retireCards(allocationId, 'CANCELLED', now);
      await repository.insertHistory({
        allocationId,
        action: 'CANCELLED',
        previousVenueId: locked.venue_id,
        previousSlotId: locked.slot_id,
        newVenueId: null,
        newSlotId: null,
        reason,
        changedBy: caller.userId,
      });
      return before;
    });
    await record(this.deps, {
      action: 'level3.allocation.cancelled',
      outcome: 'success',
      resource: { type: 'level3-allocation', id: allocationId },
      metadata: { reason },
    });
    await this.announceChanged(
      row,
      'Your Level 3 venue allocation was cancelled. A new venue will be shared with you.',
    );
    return { id: allocationId, allocationStatus: 'CANCELLED' as const };
  }

  // ==========================================================================================
  // Notifications
  // ==========================================================================================

  private async announceAllocated(rows: readonly AllocationRow[]): Promise<void> {
    const bySchool = new Map<string, { count: number; exam: string; examId: string }>();
    for (const row of rows) {
      await this.notifier.student(row.student_id, {
        type: 'LEVEL_3_VENUE_ALLOCATED',
        title: 'Your Level 3 venue is allocated',
        message: `${slotLabel(row)}. Roll number ${row.roll_number}. Address: ${row.address}, ${row.city}. Please confirm your attendance on the Level 3 page.`,
        examName: row.exam_title,
        key: row.id,
      });
      if (row.school_id) {
        const entry = bySchool.get(row.school_id) ?? {
          count: 0,
          exam: row.exam_title,
          examId: row.exam_id,
        };
        entry.count += 1;
        bySchool.set(row.school_id, entry);
      }
    }
    const stamp = clock(this.deps).toISOString();
    for (const [schoolId, entry] of bySchool) {
      await this.notifier.school(schoolId, {
        type: 'LEVEL_3_VENUE_ALLOCATED',
        title: `Level 3 venues allocated for ${String(entry.count)} students`,
        message: `${String(entry.count)} students of your school were allocated a Level 3 venue and slot.`,
        examName: entry.exam,
        key: `${entry.examId}:${stamp}`,
      });
    }
  }

  private async announceChanged(row: AllocationRow, message: string): Promise<void> {
    const stamp = clock(this.deps).toISOString();
    await this.notifier.student(row.student_id, {
      type: 'LEVEL_3_ALLOCATION_CHANGED',
      title: 'Your Level 3 exam details changed',
      message,
      examName: row.exam_title,
      key: `${row.id}:${stamp}`,
    });
    await this.notifier.school(row.school_id, {
      type: 'LEVEL_3_ALLOCATION_CHANGED',
      title: 'A Level 3 allocation changed',
      message: `${row.student_name} (${row.roll_number}): ${message}`,
      examName: row.exam_title,
      key: `${row.id}:${stamp}`,
    });
  }
}
