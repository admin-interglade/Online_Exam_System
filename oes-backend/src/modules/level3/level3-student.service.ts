import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { withTransaction } from '../../database/transaction.js';

import { Level3Notifier } from './level3.notifier.js';
import { Level3Repository } from './level3.repository.js';
import { confirmationOpen, zonedInstant } from './level3.rules.js';
import { clock, iso, type Level3Deps, record } from './level3.shared.js';

type Reason = 'LEVEL_2_NOT_QUALIFIED' | 'NOT_SHORTLISTED' | 'SHORTLIST_NOT_PUBLISHED' | 'NO_EXAM';

/**
 * The student's side of Level 3 (docs/level3-api.md, decisions 9 and 10): their own shortlist
 * state, venue and slot, and the attendance confirmation. The student is always the session;
 * no student id is ever read from the request.
 */
export class Level3StudentService {
  private readonly notifier: Level3Notifier;

  constructor(private readonly deps: Level3Deps) {
    this.notifier = new Level3Notifier(deps.db, deps.logger);
  }

  async allocationView(principal: Principal) {
    const repository = new Level3Repository(this.deps.db);
    const student = await repository.student(principal.userId);
    const closed = { opensAt: null, closesAt: null, open: false };
    const notEligible = (reason: Reason, shortlisted = false, published = false) => ({
      eligible: false,
      reason,
      shortlisted,
      shortlistPublished: published,
      allocation: null,
      attendanceStatus: null,
      confirmation: closed,
      admitCardStatus: 'NOT_AVAILABLE' as const,
    });
    if (!student) return notEligible('NO_EXAM');

    const shortlist = await repository.shortlistForStudent(principal.userId);
    if (!shortlist) {
      const qualified = await repository.level2QualifiedFor(
        principal.userId,
        student.organization_id,
      );
      return notEligible(qualified ? 'SHORTLIST_NOT_PUBLISHED' : 'LEVEL_2_NOT_QUALIFIED');
    }
    const published = shortlist.shortlist_published_at !== null;
    if (shortlist.qualification_status === 'NOT_QUALIFIED') {
      return notEligible('LEVEL_2_NOT_QUALIFIED', false, published);
    }
    if (!published) return notEligible('SHORTLIST_NOT_PUBLISHED');
    if (shortlist.shortlist_status !== 'SHORTLISTED') {
      return notEligible('NOT_SHORTLISTED', false, true);
    }

    const allocation = await repository.activeAllocationOf(shortlist.exam_id, principal.userId);
    const confirmation = {
      opensAt: iso(shortlist.confirmation_opens_at),
      closesAt: iso(shortlist.confirmation_closes_at),
      open: false,
    };
    if (!allocation) {
      return {
        eligible: true,
        shortlisted: true,
        shortlistPublished: true,
        allocation: null,
        attendanceStatus: null,
        confirmation,
        admitCardStatus: 'NOT_AVAILABLE' as const,
      };
    }
    confirmation.open = confirmationOpen({
      opensAt: shortlist.confirmation_opens_at,
      closesAt: shortlist.confirmation_closes_at,
      slotStart: zonedInstant(allocation.exam_date, allocation.start_time, this.deps.timeZone),
      now: clock(this.deps),
    });
    const available =
      allocation.card_status === 'PUBLISHED' && allocation.attendance_status === 'CONFIRMED';
    return {
      eligible: true,
      shortlisted: true,
      shortlistPublished: true,
      allocation: {
        allocationId: allocation.id,
        examId: allocation.exam_id,
        examName: allocation.exam_title,
        venueName: allocation.venue_name,
        address: allocation.address,
        city: allocation.city,
        state: allocation.state,
        pincode: allocation.pincode,
        examDate: allocation.exam_date,
        reportingTime: allocation.reporting_time,
        startTime: allocation.start_time,
        endTime: allocation.end_time,
        rollNumber: allocation.roll_number,
      },
      attendanceStatus: allocation.attendance_status,
      confirmation,
      admitCardStatus: available ? ('AVAILABLE' as const) : ('NOT_AVAILABLE' as const),
    };
  }

  /** Records the attendance confirmation. Repeating it returns the original time. */
  async confirm(principal: Principal, allocationId: string) {
    const now = clock(this.deps);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      const locked = await repository.lockAllocation(allocationId);
      // Someone else's allocation looks exactly like a missing one.
      if (locked?.student_id !== principal.userId) throw AppError.notFound('allocation');
      if (locked.allocation_status !== 'ACTIVE') {
        throw AppError.conflict('This allocation is no longer active.');
      }
      const allocation = await repository.allocation(allocationId);
      if (!allocation) throw AppError.notFound('allocation');
      if (allocation.attendance_status === 'CONFIRMED' && allocation.confirmed_at) {
        return { allocation, confirmedAt: allocation.confirmed_at, fresh: false };
      }
      const config = await repository.config(allocation.exam_id);
      const open = confirmationOpen({
        opensAt: config?.confirmation_opens_at ?? null,
        closesAt: config?.confirmation_closes_at ?? null,
        slotStart: zonedInstant(allocation.exam_date, allocation.start_time, this.deps.timeZone),
        now,
      });
      if (!open) throw new AppError('CONFIRMATION_CLOSED');
      await repository.confirmAttendance(allocationId, now);
      return { allocation, confirmedAt: now, fresh: true };
    });
    if (outcome.fresh) {
      await record(this.deps, {
        action: 'level3.attendance.confirmed',
        outcome: 'success',
        resource: { type: 'level3-allocation', id: allocationId },
        metadata: { examId: outcome.allocation.exam_id },
      });
      await this.notifier.school(outcome.allocation.school_id, {
        type: 'LEVEL_3_ATTENDANCE_CONFIRMED',
        title: 'A student confirmed Level 3 attendance',
        message: `${outcome.allocation.student_name} (${outcome.allocation.roll_number}) confirmed attendance for the Level 3 exam.`,
        examName: outcome.allocation.exam_title,
        key: allocationId,
      });
    }
    return { confirmed: true as const, confirmedAt: outcome.confirmedAt.toISOString() };
  }
}
