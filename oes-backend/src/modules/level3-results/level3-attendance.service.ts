import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { withTransaction } from '../../database/transaction.js';
import {
  callerOf,
  centralOf,
  clock,
  iso,
  level3Exam,
  Level3Repository,
  record,
  verificationStatus,
  verifyAdmitCardToken,
  zonedInstant,
} from '../level3/index.js';

import { type AttendanceRecord, Level3ResultsRepository } from './level3-results.repository.js';
import {
  attendancePercentage,
  canMarkWithoutCorrection,
  scanWindowOpen,
} from './level3-results.rules.js';
import type {
  AttendanceListQuery,
  FinalizeAttendanceBody,
  ManualBody,
  ScanBody,
} from './level3-results.schemas.js';
import { canCorrect, effectiveConfig, type ResultsDeps } from './level3-results.shared.js';

const CARD_PROBLEMS: Record<string, string> = {
  SUPERSEDED: 'This admit card was replaced by a newer version.',
  CANCELLED: 'This admit card was cancelled.',
  NOT_PUBLISHED: 'This admit card has not been published.',
  EXPIRED: 'This admit card has expired.',
};

/**
 * Level 3 attendance (docs/level3-results-api.md, decisions 1 to 4): QR scan, manual marking,
 * the summary and finalization. Attendance rows are created lazily from the active allocations,
 * so every allocation counts as PENDING until someone marks it.
 */
export class Level3AttendanceService {
  constructor(private readonly deps: ResultsDeps) {}

  private get level3() {
    return new Level3Repository(this.deps.db);
  }

  private get repository() {
    return new Level3ResultsRepository(this.deps.db);
  }

  async summary(
    principal: Principal,
    query: { examId: string; venueId?: string | undefined; slotId?: string | undefined },
  ) {
    const caller = callerOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, query.examId);
    await this.repository.syncAttendance(exam.id);
    const counts = await this.repository.attendanceCounts(exam.id, {
      venueId: query.venueId,
      slotId: query.slotId,
      schoolId: caller.schoolId,
    });
    return {
      totalAllocated: counts.total,
      present: counts.present,
      absent: counts.absent,
      pending: Math.max(0, counts.total - counts.present - counts.absent),
      attendancePercentage: attendancePercentage(counts.present, counts.total),
      finalized: counts.total > 0 && counts.finalized === counts.total,
    };
  }

  async list(principal: Principal, query: AttendanceListQuery) {
    const caller = callerOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, query.examId);
    await this.repository.syncAttendance(exam.id);
    const { rows, total } = await this.repository.listAttendance(exam.id, {
      venueId: query.venueId,
      slotId: query.slotId,
      schoolId: caller.schoolId,
      search: query.search,
      status: query.status,
      ...toLimitOffset(query),
    });
    return {
      items: rows.map((row) => ({
        allocationId: row.allocation_id,
        studentId: row.student_id,
        rollNumber: row.roll_number,
        studentName: row.student_name,
        applicationNumber: row.application_number,
        schoolName: row.school_name,
        venueName: row.venue_name,
        examDate: row.exam_date,
        slotId: row.slot_id,
        startTime: row.start_time,
        endTime: row.end_time,
        attendanceStatus: row.attendance_status,
        checkInTime: iso(row.check_in_time),
        method: row.method,
        finalized: row.finalized,
      })),
      pagination: buildPageMeta(query, total),
    };
  }

  // ==========================================================================================
  // QR scan
  // ==========================================================================================

  async scan(principal: Principal, body: ScanBody) {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, body.examId);
    const now = clock(this.deps);
    const invalid = (message: string) =>
      new AppError('ADMIT_CARD_INVALID', {
        message,
        details: [{ field: 'qrToken', issue: message }],
      });

    const payload = verifyAdmitCardToken(this.deps.signingSecret, body.qrToken);
    const card = payload ? await this.repository.cardForScan(payload.admitCardId) : undefined;
    if (!payload || !card || card.document_version !== payload.version) {
      throw invalid('This QR code is not a valid admit card.');
    }
    if (card.exam_id !== exam.id) {
      throw new AppError('WRONG_EXAM', {
        details: [{ field: 'qrToken', issue: 'This admit card belongs to a different exam.' }],
      });
    }
    const slotEnd = zonedInstant(card.exam_date, card.end_time, this.deps.timeZone);
    const state = verificationStatus({
      cardStatus: card.card_status,
      allocationActive: card.allocation_status === 'ACTIVE',
      slotEnd,
      now,
    });
    if (state !== 'VALID') throw invalid(CARD_PROBLEMS[state] ?? 'This admit card is not valid.');
    if (card.slot_id !== body.slotId) {
      throw new AppError('WRONG_SLOT', {
        details: [{ field: 'slotId', issue: 'The student is allocated to a different slot.' }],
      });
    }
    const reporting = zonedInstant(card.exam_date, card.reporting_time, this.deps.timeZone);
    if (!scanWindowOpen({ reporting, end: slotEnd, now })) {
      throw new AppError('OUTSIDE_SCAN_WINDOW', {
        details: [
          {
            field: 'slotId',
            issue: 'Scanning is open from 2 hours before reporting until the slot ends.',
          },
        ],
      });
    }

    await this.repository.syncAttendance(exam.id);
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3ResultsRepository(trx);
      const attendance = await repository.attendanceOfAllocation(card.allocation_id, true);
      if (!attendance) throw invalid('The student is no longer allocated to this slot.');
      if (attendance.status === 'PRESENT') {
        throw new AppError('ATTENDANCE_ALREADY_MARKED', {
          details: [
            { field: 'studentName', issue: attendance.student_name },
            { field: 'rollNumber', issue: attendance.roll_number },
            { field: 'checkInTime', issue: attendance.check_in_time?.toISOString() ?? '' },
          ],
        });
      }
      if (attendance.finalized_at && !canCorrect(principal)) {
        throw new AppError('CORRECTION_REQUIRED');
      }
      await repository.writeAttendance(attendance.id, {
        status: 'PRESENT',
        method: 'QR_SCAN',
        checkInTime: now,
        by: caller.userId,
        at: now,
        reason: null,
      });
      await repository.attendanceHistory({
        attendanceId: attendance.id,
        previous: attendance.status,
        next: 'PRESENT',
        method: 'QR_SCAN',
        reason: null,
        correction: attendance.finalized_at !== null,
        by: caller.userId,
      });
      return attendance;
    });
    await record(this.deps, {
      action: 'level3.attendance.scanned',
      outcome: 'success',
      resource: { type: 'level3-allocation', id: card.allocation_id },
      metadata: { examId: exam.id, slotId: body.slotId, studentId: result.student_id },
    });
    return this.scanDto(result, 'PRESENT', now, 'QR_SCAN');
  }

  // ==========================================================================================
  // Manual
  // ==========================================================================================

  async mark(principal: Principal, body: ManualBody) {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, body.examId);
    await this.repository.syncAttendance(exam.id);
    const now = clock(this.deps);

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3ResultsRepository(trx);
      const attendance = await repository.attendanceOfAllocation(body.allocationId, true);
      if (!attendance || attendance.exam_id !== exam.id) throw AppError.notFound('allocation');
      // Repeating the same mark is a no-op.
      if (attendance.status === body.status) return { attendance, changed: false };
      const plain = canMarkWithoutCorrection({
        current: attendance.status,
        next: body.status,
        finalized: attendance.finalized_at !== null,
      });
      if (!plain && !canCorrect(principal)) throw new AppError('CORRECTION_REQUIRED');
      if (body.status === 'ABSENT' && (await repository.resultOf(exam.id, attendance.student_id))) {
        throw AppError.conflict('The student already has a result and cannot be marked absent.');
      }
      await repository.writeAttendance(attendance.id, {
        status: body.status,
        method: 'MANUAL',
        checkInTime: body.status === 'PRESENT' ? now : null,
        by: caller.userId,
        at: now,
        reason: body.reason,
      });
      await repository.attendanceHistory({
        attendanceId: attendance.id,
        previous: attendance.status,
        next: body.status,
        method: 'MANUAL',
        reason: body.reason,
        correction: !plain,
        by: caller.userId,
      });
      return { attendance, changed: true, correction: !plain };
    });
    if (outcome.changed) {
      await record(this.deps, {
        action: outcome.correction ? 'level3.attendance.corrected' : 'level3.attendance.marked',
        outcome: 'success',
        resource: { type: 'level3-allocation', id: body.allocationId },
        metadata: { examId: exam.id, status: body.status, reason: body.reason },
      });
    }
    const { attendance } = outcome;
    return outcome.changed
      ? this.scanDto(attendance, body.status, now, 'MANUAL')
      : this.scanDto(attendance, attendance.status, attendance.check_in_time, 'MANUAL');
  }

  private scanDto(
    attendance: AttendanceRecord,
    status: AttendanceRecord['status'],
    checkIn: Date | null,
    method: 'QR_SCAN' | 'MANUAL',
  ) {
    return {
      studentId: attendance.student_id,
      studentName: attendance.student_name,
      rollNumber: attendance.roll_number,
      schoolName: attendance.school_name,
      attendanceStatus: status,
      checkInTime: status === 'PRESENT' ? iso(checkIn) : null,
      method,
    };
  }

  // ==========================================================================================
  // Finalize
  // ==========================================================================================

  async finalize(principal: Principal, body: FinalizeAttendanceBody) {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, body.examId);
    await this.repository.syncAttendance(exam.id);
    const config = await effectiveConfig(this.repository, exam.id);
    const now = clock(this.deps);
    const scope = { venueId: body.venueId, slotId: body.slotId };

    const slots = await this.repository.scopeSlots(exam.id, scope);
    const running = slots.filter(
      (slot) => zonedInstant(slot.exam_date, slot.end_time, this.deps.timeZone) > now,
    );
    if (running.length > 0) {
      throw new AppError('SLOT_NOT_COMPLETED', {
        details: running.map((slot) => ({
          field: 'slotId',
          issue: `Slot ${slot.exam_date} ends at ${slot.end_time} and has not finished.`,
        })),
      });
    }

    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3ResultsRepository(trx);
      const rows = await repository.lockScopeAttendance(exam.id, scope);
      const open = rows.filter((row) => row.finalized_at === null);
      const pending = open.filter((row) => row.status === 'PENDING');
      if (pending.length > 0 && config.pendingAttendancePolicy === 'BLOCK') {
        throw new AppError('PENDING_ATTENDANCE', {
          details: [
            { field: 'status', issue: `${String(pending.length)} students are still pending.` },
          ],
        });
      }
      await repository.finalizeAttendanceRows(
        open.map((row) => row.id),
        pending.map((row) => row.id),
        caller.userId,
        now,
      );
      return { finalizedCount: open.length, markedAbsent: pending.length };
    });
    if (result.finalizedCount > 0) {
      await record(this.deps, {
        action: 'level3.attendance.finalized',
        outcome: 'success',
        resource: { type: 'exam', id: exam.id },
        metadata: { ...result, venueId: body.venueId ?? null, slotId: body.slotId ?? null },
      });
    }
    return result;
  }
}
