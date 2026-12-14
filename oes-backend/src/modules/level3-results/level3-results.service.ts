import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { withTransaction } from '../../database/transaction.js';
import {
  callerOf,
  centralOf,
  clock,
  level3Exam,
  Level3Repository,
  record,
} from '../level3/index.js';

import { Level3ResultsRepository, type ResultListRow } from './level3-results.repository.js';
import { percentageOf, round2, scoreProblem } from './level3-results.rules.js';
import type {
  CorrectBody,
  ResultListQuery,
  SaveResultBody,
  SaveResultConfigBody,
} from './level3-results.schemas.js';
import {
  type EffectiveConfig,
  effectiveConfig,
  isoOrNull,
  requireEntryOpen,
  type ResultsDeps,
} from './level3-results.shared.js';

export function configDto(config: EffectiveConfig) {
  return {
    examId: config.examId,
    maximumMarks: config.maximumMarks,
    qualifyingPercentage: config.qualifyingPercentage,
    resultEntryOpensAt: isoOrNull(config.opensAt),
    resultEntryClosesAt: isoOrNull(config.closesAt),
    tieBreaker: config.tieBreaker,
    winnerCount: config.winnerCount,
    runnerUpCount: config.runnerUpCount,
    leaderboardVisibility: config.leaderboardVisibility,
    allowPartialImport: config.allowPartialImport,
    certificateTypes: config.certificateTypes,
    pendingAttendancePolicy: config.pendingAttendancePolicy,
  };
}

function resultRowDto(row: ResultListRow) {
  return {
    studentId: row.student_id,
    rollNumber: row.roll_number,
    studentName: row.student_name,
    schoolName: row.school_name,
    attendanceStatus: row.attendance_status,
    maximumMarks: row.maximum_marks,
    score: row.score,
    percentage: row.percentage,
    resultStatus: row.result_status,
    resultId: row.result_id,
    version: row.version,
    remarks: row.remarks,
  };
}

const scoreError = (message: string) => AppError.validation([{ field: 'score', issue: message }]);

/**
 * Level 3 result entry (docs/level3-results-api.md, decisions 5 to 8): the configuration, the
 * result table, one-by-one entry, correction of finalized results and finalization. Scores are
 * always validated against the exam's maximum marks on the server.
 */
export class Level3ResultsService {
  constructor(private readonly deps: ResultsDeps) {}

  private get level3() {
    return new Level3Repository(this.deps.db);
  }

  private get repository() {
    return new Level3ResultsRepository(this.deps.db);
  }

  // ==========================================================================================
  // Configuration
  // ==========================================================================================

  async getConfig(principal: Principal, examId: string) {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, examId);
    return configDto(await effectiveConfig(this.repository, exam.id));
  }

  async saveConfig(principal: Principal, body: SaveResultConfigBody) {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, body.examId);
    const opensAt = body.resultEntryOpensAt ? new Date(body.resultEntryOpensAt) : null;
    const closesAt = body.resultEntryClosesAt ? new Date(body.resultEntryClosesAt) : null;
    if (opensAt && closesAt && opensAt >= closesAt) {
      throw AppError.validation([
        { field: 'resultEntryClosesAt', issue: 'The entry window must close after it opens.' },
      ]);
    }

    await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3ResultsRepository(trx);
      const stored = await repository.lockConfig(caller.organizationId, exam.id);
      const current = await effectiveConfig(repository, exam.id, stored);
      const marksChanged = body.maximumMarks !== current.maximumMarks;
      const rankingChanged =
        marksChanged ||
        body.qualifyingPercentage !== current.qualifyingPercentage ||
        body.tieBreaker !== current.tieBreaker ||
        body.winnerCount !== current.winnerCount ||
        body.runnerUpCount !== current.runnerUpCount;
      if (current.resultsPublishedAt && rankingChanged) {
        throw new AppError('RESULT_PUBLISHED', {
          details: [
            { field: 'examId', issue: 'Results are published; ranking rules cannot change.' },
          ],
        });
      }
      if (marksChanged && (await repository.presentCount(exam.id)) > 0) {
        const rows = await repository.presentWithoutResult(exam.id);
        const present = await repository.presentCount(exam.id);
        if (rows.total < present) {
          throw AppError.conflict('Maximum marks cannot change after results were entered.');
        }
      }
      await repository.saveConfig(exam.id, {
        maximumMarks: body.maximumMarks,
        qualifyingPercentage: body.qualifyingPercentage,
        opensAt,
        closesAt,
        tieBreaker: body.tieBreaker,
        winnerCount: body.winnerCount,
        runnerUpCount: body.runnerUpCount,
        pendingPolicy: body.pendingAttendancePolicy,
        visibility: body.leaderboardVisibility,
        allowPartial: body.allowPartialImport,
        certificateTypes: body.certificateTypes,
        updatedBy: caller.userId,
      });
      if (rankingChanged && stored.ranking_status === 'CALCULATED') {
        await repository.setRankingStatus(exam.id, 'STALE');
      }
    });
    await record(this.deps, {
      action: 'level3.results.config-saved',
      outcome: 'success',
      resource: { type: 'exam', id: exam.id },
      metadata: { tieBreaker: body.tieBreaker, maximumMarks: body.maximumMarks },
    });
    return configDto(await effectiveConfig(this.repository, exam.id));
  }

  // ==========================================================================================
  // Table
  // ==========================================================================================

  async list(principal: Principal, query: ResultListQuery) {
    const caller = callerOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, query.examId);
    await this.repository.syncAttendance(exam.id);
    const config = await effectiveConfig(this.repository, exam.id);
    const schoolId = caller.schoolId ?? query.schoolId ?? null;
    const { rows, total } = await this.repository.listResults(exam.id, config.maximumMarks, {
      venueId: query.venueId,
      slotId: query.slotId,
      schoolId,
      search: query.search,
      resultStatus: query.resultStatus,
      ...toLimitOffset(query),
    });
    const summary = await this.repository.resultSummary(exam.id, { schoolId });
    return {
      items: rows.map(resultRowDto),
      pagination: buildPageMeta(query, total),
      summary: { ...summary, rankingStatus: config.rankingStatus },
    };
  }

  async detail(principal: Principal, examId: string, studentId: string) {
    const caller = callerOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, examId);
    await this.repository.syncAttendance(exam.id);
    const config = await effectiveConfig(this.repository, exam.id);
    const row = await this.repository.resultDetail(exam.id, studentId, config.maximumMarks, {
      schoolId: caller.schoolId,
    });
    if (!row) throw AppError.notFound('student');
    return {
      studentId: row.student_id,
      rollNumber: row.roll_number,
      studentName: row.student_name,
      attendanceStatus: row.attendance_status,
      maximumMarks: row.maximum_marks,
      score: row.score,
      resultStatus: row.result_status,
      resultId: row.result_id,
      version: row.version,
      remarks: row.remarks,
    };
  }

  // ==========================================================================================
  // Entry
  // ==========================================================================================

  async save(principal: Principal, body: SaveResultBody) {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, body.examId);
    const now = clock(this.deps);
    await this.repository.syncAttendance(exam.id);
    const config = await effectiveConfig(this.repository, exam.id);
    requireEntryOpen(config, now);
    const problem = scoreProblem(body.score, config.maximumMarks);
    if (problem) throw scoreError(problem);
    const score = round2(body.score);
    const percentage = percentageOf(score, config.maximumMarks);
    const remarks = body.remarks === undefined || body.remarks === '' ? null : body.remarks;

    const saved = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3ResultsRepository(trx);
      const stored = await repository.lockConfig(caller.organizationId, exam.id);
      if (stored.results_finalized_at) {
        throw new AppError('RESULT_FINALIZED', {
          details: [{ field: 'examId', issue: 'The results are finalized.' }],
        });
      }
      const allocation = await new Level3Repository(trx).activeAllocationOf(
        exam.id,
        body.studentId,
      );
      const attendance = allocation
        ? await repository.attendanceOfAllocation(allocation.id)
        : undefined;
      if (!allocation || !attendance) throw AppError.notFound('student');
      if (attendance.status !== 'PRESENT') {
        throw new AppError('NOT_PRESENT', {
          details: [
            { field: 'studentId', issue: 'Only students marked present can have a result.' },
          ],
        });
      }
      const existing = await repository.resultOf(exam.id, body.studentId, true);
      if (existing && existing.result_status !== 'DRAFT') {
        throw new AppError('RESULT_FINALIZED', {
          details: [{ field: 'studentId', issue: 'The result is already finalized.' }],
        });
      }
      let resultId: string;
      let version: number;
      if (existing) {
        version = await repository.updateResult(existing.id, {
          score,
          percentage,
          remarks: body.remarks === undefined ? undefined : remarks,
          by: caller.userId,
        });
        resultId = existing.id;
      } else {
        const inserted = await repository.insertResult({
          organizationId: caller.organizationId,
          examId: exam.id,
          studentId: body.studentId,
          allocationId: allocation.id,
          maximumMarks: config.maximumMarks,
          score,
          percentage,
          remarks,
          by: caller.userId,
        });
        resultId = inserted.id;
        version = inserted.version;
      }
      await repository.resultHistory({
        resultId,
        version,
        action: 'ENTERED',
        previous: existing?.score ?? null,
        next: score,
        reason: null,
        by: caller.userId,
      });
      return { resultId, version };
    });
    await record(this.deps, {
      action: 'level3.result.saved',
      outcome: 'success',
      resource: { type: 'level3-result', id: saved.resultId },
      metadata: { examId: exam.id, studentId: body.studentId, score, version: saved.version },
    });
    return {
      studentId: body.studentId,
      score,
      percentage,
      resultStatus: 'DRAFT' as const,
    };
  }

  // ==========================================================================================
  // Correction
  // ==========================================================================================

  async correct(principal: Principal, resultId: string, body: CorrectBody) {
    const caller = centralOf(principal);
    const result = await this.repository.resultById(resultId);
    if (!result) throw AppError.notFound('result');
    const exam = await level3Exam(this.level3, caller.organizationId, result.exam_id);

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3ResultsRepository(trx);
      const locked = await repository.resultById(resultId, true);
      if (!locked) throw AppError.notFound('result');
      if (locked.result_status === 'PUBLISHED') throw new AppError('RESULT_PUBLISHED');
      if (locked.result_status === 'ABSENT') throw new AppError('NOT_PRESENT');
      if (locked.result_status !== 'FINALIZED') {
        throw AppError.conflict(
          'Only finalized results use the correction workflow. Save the result instead.',
        );
      }
      const problem = scoreProblem(body.score, locked.maximum_marks);
      if (problem) throw scoreError(problem);
      const score = round2(body.score);
      const version = await repository.correctResult(
        locked.id,
        score,
        percentageOf(score, locked.maximum_marks),
        caller.userId,
      );
      await repository.resultHistory({
        resultId: locked.id,
        version,
        action: 'CORRECTED',
        previous: locked.score,
        next: score,
        reason: body.reason,
        by: caller.userId,
      });
      // Ranks of the old scores are no longer true: recalculation is required before publishing.
      const config = await repository.lockConfig(caller.organizationId, exam.id);
      if (config.ranking_status === 'CALCULATED') {
        await repository.setRankingStatus(exam.id, 'STALE');
      }
      return { score, version, previous: locked.score };
    });
    await record(this.deps, {
      action: 'level3.result.corrected',
      outcome: 'success',
      resource: { type: 'level3-result', id: resultId },
      metadata: {
        examId: exam.id,
        previous: outcome.previous,
        score: outcome.score,
        reason: body.reason,
      },
    });
    return {
      studentId: result.student_id,
      score: outcome.score,
      percentage: percentageOf(outcome.score, result.maximum_marks),
      resultStatus: 'FINALIZED' as const,
    };
  }

  // ==========================================================================================
  // Finalize
  // ==========================================================================================

  async finalize(principal: Principal, examId: string) {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, examId);
    await this.repository.syncAttendance(exam.id);
    const now = clock(this.deps);

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3ResultsRepository(trx);
      const stored = await repository.lockConfig(caller.organizationId, exam.id);
      if (stored.results_finalized_at) return { unchanged: true, finalized: 0 };
      const config = await effectiveConfig(repository, exam.id, stored);
      const attendance = await repository.attendanceFinalization(exam.id);
      if (attendance.total === 0 || attendance.open > 0) {
        throw new AppError('ATTENDANCE_NOT_FINALIZED', {
          details: [
            {
              field: 'examId',
              issue:
                attendance.total === 0
                  ? 'No student is allocated to this exam.'
                  : `${String(attendance.open)} attendance records are not finalized.`,
            },
          ],
        });
      }
      if (await repository.hasProcessingImport(exam.id)) throw new AppError('IMPORT_IN_PROGRESS');
      const missing = await repository.presentWithoutResult(exam.id);
      if (missing.total > 0 || (await repository.presentCount(exam.id)) === 0) {
        throw new AppError('RESULTS_INCOMPLETE', {
          details:
            missing.total > 0
              ? missing.rolls.map((roll) => ({
                  field: 'rollNumber',
                  issue: `${roll} has no result.`,
                }))
              : [{ field: 'examId', issue: 'No student was present.' }],
        });
      }
      const rows = await repository.finalizeResultRows(
        caller.organizationId,
        exam.id,
        config.maximumMarks,
        now,
      );
      await repository.stampResultsFinalized(exam.id, now, caller.userId);
      return { unchanged: false, finalized: rows.finalized };
    });
    if (!outcome.unchanged) {
      await record(this.deps, {
        action: 'level3.results.finalized',
        outcome: 'success',
        resource: { type: 'exam', id: exam.id },
        metadata: { finalized: outcome.finalized },
      });
    }
    return outcome;
  }
}
