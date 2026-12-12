import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { withTransaction } from '../../database/transaction.js';

import { Level3Notifier } from './level3.notifier.js';
import { Level3Repository, type SlotRow, type VenueRow } from './level3.repository.js';
import { slotProblems, slotsOverlap } from './level3.rules.js';
import type {
  CreateSlotBody,
  CreateVenueBody,
  UpdateSlotBody,
  UpdateVenueBody,
} from './level3.schemas.js';
import {
  callerOf,
  centralOf,
  clock,
  type Level3Deps,
  level3Exam,
  record,
  toNumber,
} from './level3.shared.js';
import { reissueAdmitCard } from './level3-admit-card.service.js';

const STALE = 'This venue was changed by someone else. Reload it to see the latest values.';

export function venueDto(row: VenueRow) {
  return {
    id: row.id,
    examId: row.exam_id,
    name: row.name,
    address: row.address,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    latitude: toNumber(row.latitude),
    longitude: toNumber(row.longitude),
    capacity: row.capacity,
    contactPerson: row.contact_person,
    contactNumber: row.contact_number,
    contactEmail: row.contact_email,
    status: row.status,
    allocatedCount: row.allocated_count,
    availableCapacity: Math.max(row.capacity - row.allocated_count, 0),
    slotCount: row.slot_count,
    updatedAt: row.updated_at.toISOString(),
  };
}

export function slotDto(row: SlotRow) {
  return {
    id: row.id,
    venueId: row.venue_id,
    examDate: row.exam_date,
    reportingTime: row.reporting_time,
    startTime: row.start_time,
    endTime: row.end_time,
    capacity: row.capacity,
    status: row.status,
    allocatedCount: row.allocated_count,
    availableCapacity: Math.max(row.capacity - row.allocated_count, 0),
  };
}

const empty = (value: string | undefined | null): string | null =>
  value === undefined || value === null || value.trim() === '' ? null : value.trim();

/**
 * Venues and their slots (docs/level3-api.md, decision 5). A change that moves students (venue
 * address, slot date or time) after the admit cards were generated supersedes the affected cards
 * and notifies the students and their schools.
 */
export class Level3VenuesService {
  private readonly notifier: Level3Notifier;

  constructor(private readonly deps: Level3Deps) {
    this.notifier = new Level3Notifier(deps.db, deps.logger);
  }

  // ==========================================================================================
  // Venues
  // ==========================================================================================

  async listVenues(principal: Principal, examId: string) {
    const caller = callerOf(principal);
    const repository = new Level3Repository(this.deps.db);
    await level3Exam(repository, caller.organizationId, examId);
    return (await repository.venues(examId)).map(venueDto);
  }

  async createVenue(principal: Principal, body: CreateVenueBody) {
    const caller = centralOf(principal);
    const id = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      await level3Exam(repository, caller.organizationId, body.examId);
      return repository.insertVenue({
        organizationId: caller.organizationId,
        examId: body.examId,
        name: body.name,
        address: body.address,
        city: body.city,
        state: body.state,
        pincode: body.pincode,
        latitude: body.latitude ?? null,
        longitude: body.longitude ?? null,
        capacity: body.capacity,
        contactPerson: empty(body.contactPerson),
        contactNumber: empty(body.contactNumber),
        contactEmail: empty(body.contactEmail),
        createdBy: caller.userId,
      });
    });
    await record(this.deps, {
      action: 'level3.venue.created',
      outcome: 'success',
      resource: { type: 'level3-venue', id },
      metadata: { examId: body.examId, capacity: body.capacity },
    });
    return this.venueOf(caller.organizationId, id);
  }

  private async venueOf(organizationId: string, venueId: string) {
    const venue = await new Level3Repository(this.deps.db).venue(organizationId, venueId);
    if (!venue) throw AppError.notFound('venue');
    return venueDto(venue);
  }

  async updateVenue(principal: Principal, venueId: string, body: UpdateVenueBody) {
    const caller = centralOf(principal);
    const now = clock(this.deps);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      const current = await repository.venue(caller.organizationId, venueId);
      if (!current) throw AppError.notFound('venue');
      await repository.lockVenue(venueId);
      if (
        body.expectedUpdatedAt &&
        new Date(body.expectedUpdatedAt).getTime() !== current.updated_at.getTime()
      ) {
        throw AppError.conflict(STALE);
      }
      if (body.capacity !== undefined) {
        const allocated = await repository.venueAllocatedCount(venueId);
        if (body.capacity < allocated) throw new AppError('CAPACITY_BELOW_ALLOCATED');
        const largest = Math.max(
          0,
          ...(await repository.slots(venueId)).map((slot) => slot.capacity),
        );
        if (body.capacity < largest) {
          throw AppError.validation([
            {
              field: 'capacity',
              issue: 'The venue capacity cannot be lower than the capacity of one of its slots.',
            },
          ]);
        }
      }
      const set: Record<string, unknown> = {};
      const assign = (column: string, value: unknown) => {
        if (value !== undefined) set[column] = value;
      };
      assign('name', body.name);
      assign('address', body.address);
      assign('city', body.city);
      assign('state', body.state);
      assign('pincode', body.pincode);
      assign('latitude', body.latitude);
      assign('longitude', body.longitude);
      assign('capacity', body.capacity);
      assign('status', body.status);
      if (body.contactPerson !== undefined) set.contact_person = empty(body.contactPerson);
      if (body.contactNumber !== undefined) set.contact_number = empty(body.contactNumber);
      if (body.contactEmail !== undefined) set.contact_email = empty(body.contactEmail);
      await repository.updateVenue(venueId, set);

      const moved =
        body.name !== undefined ||
        body.address !== undefined ||
        body.city !== undefined ||
        body.state !== undefined ||
        body.pincode !== undefined;
      const affected = moved ? await this.reissueForVenue(trx, venueId, now) : [];
      return { affected, examId: current.exam_id };
    });
    await this.announce(
      outcome.affected,
      outcome.examId,
      'The venue details of your Level 3 exam changed.',
    );
    await record(this.deps, {
      action: 'level3.venue.updated',
      outcome: 'success',
      resource: { type: 'level3-venue', id: venueId },
      metadata: { fields: Object.keys(body), reissued: outcome.affected.length },
    });
    return this.venueOf(caller.organizationId, venueId);
  }

  async deleteVenue(principal: Principal, venueId: string) {
    const caller = centralOf(principal);
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      if (!(await repository.venue(caller.organizationId, venueId))) {
        throw AppError.notFound('venue');
      }
      await repository.lockVenue(venueId);
      if (await repository.venueHasAllocations(venueId)) {
        throw new AppError('VENUE_HAS_ALLOCATIONS');
      }
      await repository.deleteVenue(venueId);
    });
    await record(this.deps, {
      action: 'level3.venue.deleted',
      outcome: 'success',
      resource: { type: 'level3-venue', id: venueId },
    });
    return { deleted: true as const };
  }

  // ==========================================================================================
  // Slots
  // ==========================================================================================

  async listSlots(principal: Principal, venueId: string) {
    const caller = callerOf(principal);
    const repository = new Level3Repository(this.deps.db);
    if (!(await repository.venue(caller.organizationId, venueId))) throw AppError.notFound('venue');
    return (await repository.slots(venueId)).map(slotDto);
  }

  async createSlot(principal: Principal, venueId: string, body: CreateSlotBody) {
    const caller = centralOf(principal);
    const id = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      if (!(await repository.venue(caller.organizationId, venueId))) {
        throw AppError.notFound('venue');
      }
      const venue = await repository.lockVenue(venueId);
      if (venue.status !== 'ACTIVE') throw new AppError('VENUE_INACTIVE');
      this.check(body, venue.capacity);
      await this.assertNoOverlap(repository, venueId, null, body);
      return repository.insertSlot(venueId, body);
    });
    await record(this.deps, {
      action: 'level3.slot.created',
      outcome: 'success',
      resource: { type: 'level3-slot', id },
      metadata: { venueId, ...body },
    });
    return this.slotOf(venueId, id);
  }

  private async slotOf(venueId: string, slotId: string) {
    const slot = await new Level3Repository(this.deps.db).slot(venueId, slotId);
    if (!slot) throw AppError.notFound('slot');
    return slotDto(slot);
  }

  private check(
    slot: { reportingTime: string; startTime: string; endTime: string; capacity: number },
    venueCapacity: number,
  ): void {
    const problems = slotProblems(slot, venueCapacity);
    if (problems.length > 0) throw AppError.validation(problems);
  }

  private async assertNoOverlap(
    repository: Level3Repository,
    venueId: string,
    exceptSlotId: string | null,
    slot: { examDate: string; startTime: string; endTime: string },
  ): Promise<void> {
    const others = await repository.otherSlots(venueId, exceptSlotId);
    if (
      others.some((other) =>
        slotsOverlap(slot, {
          examDate: other.exam_date,
          startTime: other.start_time,
          endTime: other.end_time,
        }),
      )
    ) {
      throw new AppError('SLOT_OVERLAP');
    }
  }

  async updateSlot(principal: Principal, venueId: string, slotId: string, body: UpdateSlotBody) {
    const caller = centralOf(principal);
    const now = clock(this.deps);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      if (!(await repository.venue(caller.organizationId, venueId))) {
        throw AppError.notFound('venue');
      }
      const venue = await repository.lockVenue(venueId);
      const current = await repository.slot(venueId, slotId);
      if (!current) throw AppError.notFound('slot');
      await repository.lockSlot(slotId);
      const next = {
        examDate: body.examDate ?? current.exam_date,
        reportingTime: body.reportingTime ?? current.reporting_time,
        startTime: body.startTime ?? current.start_time,
        endTime: body.endTime ?? current.end_time,
        capacity: body.capacity ?? current.capacity,
        status: body.status ?? current.status,
      };
      this.check(next, venue.capacity);
      const allocated = await repository.slotAllocatedCount(slotId);
      if (next.capacity < allocated) throw new AppError('CAPACITY_BELOW_ALLOCATED');
      if (next.status === 'INACTIVE' && allocated > 0) throw new AppError('SLOT_HAS_ASSIGNMENTS');
      if (next.status === 'ACTIVE') await this.assertNoOverlap(repository, venueId, slotId, next);
      await repository.updateSlot(slotId, next);
      const timeChanged =
        next.examDate !== current.exam_date ||
        next.reportingTime !== current.reporting_time ||
        next.startTime !== current.start_time ||
        next.endTime !== current.end_time;
      const affected = timeChanged ? await this.reissueForSlot(trx, slotId, now) : [];
      return { affected, examId: current.exam_id };
    });
    await this.announce(
      outcome.affected,
      outcome.examId,
      'The date or time of your Level 3 exam slot changed.',
    );
    await record(this.deps, {
      action: 'level3.slot.updated',
      outcome: 'success',
      resource: { type: 'level3-slot', id: slotId },
      metadata: { venueId, fields: Object.keys(body), reissued: outcome.affected.length },
    });
    return this.slotOf(venueId, slotId);
  }

  async deleteSlot(principal: Principal, venueId: string, slotId: string) {
    const caller = centralOf(principal);
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      if (!(await repository.venue(caller.organizationId, venueId))) {
        throw AppError.notFound('venue');
      }
      if (!(await repository.slot(venueId, slotId))) throw AppError.notFound('slot');
      await repository.lockSlot(slotId);
      if (await repository.slotHasAllocations(slotId)) throw new AppError('SLOT_HAS_ASSIGNMENTS');
      await repository.deleteSlot(slotId);
    });
    await record(this.deps, {
      action: 'level3.slot.deleted',
      outcome: 'success',
      resource: { type: 'level3-slot', id: slotId },
    });
    return { deleted: true as const };
  }

  // ==========================================================================================
  // Reissue after a change
  // ==========================================================================================

  private async reissueFor(
    trx: Parameters<typeof reissueAdmitCard>[0],
    column: 'venue_id' | 'slot_id',
    id: string,
    now: Date,
  ) {
    const repository = new Level3Repository(trx);
    const rows = await (column === 'venue_id'
      ? repository.activeAllocationsOfVenue(id)
      : repository.activeAllocationsOfSlot(id));
    const affected: { studentId: string; schoolId: string | null }[] = [];
    for (const allocation of rows) {
      await reissueAdmitCard(trx, allocation, now);
      await repository.resetAttendance(allocation.id);
      affected.push({ studentId: allocation.student_id, schoolId: allocation.school_id });
    }
    return affected;
  }

  private reissueForVenue(trx: Parameters<typeof reissueAdmitCard>[0], venueId: string, now: Date) {
    return this.reissueFor(trx, 'venue_id', venueId, now);
  }

  private reissueForSlot(trx: Parameters<typeof reissueAdmitCard>[0], slotId: string, now: Date) {
    return this.reissueFor(trx, 'slot_id', slotId, now);
  }

  /** Notifies the students (and one summary per school) after a change moved their exam. */
  private async announce(
    affected: { studentId: string; schoolId: string | null }[],
    examId: string,
    message: string,
  ): Promise<void> {
    if (affected.length === 0) return;
    const exam = await new Level3Repository(this.deps.db).examById(examId);
    const examName = exam?.title ?? 'Level 3';
    const stamp = clock(this.deps).toISOString();
    const bySchool = new Map<string, number>();
    for (const item of affected) {
      await this.notifier.student(item.studentId, {
        type: 'LEVEL_3_ALLOCATION_CHANGED',
        title: 'Your Level 3 exam details changed',
        message: `${message} Open the Level 3 page for the new details and download your admit card again.`,
        examName,
        key: `${examId}:${stamp}`,
      });
      if (item.schoolId) bySchool.set(item.schoolId, (bySchool.get(item.schoolId) ?? 0) + 1);
    }
    for (const [schoolId, count] of bySchool) {
      await this.notifier.school(schoolId, {
        type: 'LEVEL_3_ALLOCATION_CHANGED',
        title: `Level 3 details changed for ${String(count)} students`,
        message: `${message} ${String(count)} students of your school are affected.`,
        examName,
        key: `${examId}:${stamp}`,
      });
    }
  }
}
