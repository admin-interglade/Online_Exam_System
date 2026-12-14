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

import { Level3ResultsNotifier } from './level3-results.notifier.js';
import { Level3ResultsRepository } from './level3-results.repository.js';
import { outcomeOf, type RankInput, rankStudents, winnerTypeFor } from './level3-results.rules.js';
import type { CertificateListQuery, RankingListQuery } from './level3-results.schemas.js';
import { effectiveConfig, isoOrNull, type ResultsDeps } from './level3-results.shared.js';
import type { CertificateType, FinalResult } from './level3-results.tables.js';

const WINNER_LABEL: Record<string, string> = {
  FIRST: 'first position',
  SECOND: 'second position',
  THIRD: 'third position',
  RUNNER_UP: 'a runner-up position',
};

/**
 * Level 3 ranking, publication and certificate records (docs/level3-results-api.md, decisions 10
 * to 12). Ranking runs only on finalized results; publication needs a current ranking and is
 * idempotent: a second call changes nothing and creates no certificate or notification.
 */
export class Level3RankingService {
  constructor(private readonly deps: ResultsDeps) {}

  private get level3() {
    return new Level3Repository(this.deps.db);
  }

  private get repository() {
    return new Level3ResultsRepository(this.deps.db);
  }

  // ==========================================================================================
  // Calculate
  // ==========================================================================================

  async calculate(principal: Principal, examId: string) {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, examId);
    const now = clock(this.deps);

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3ResultsRepository(trx);
      const stored = await repository.lockConfig(caller.organizationId, exam.id);
      if (!stored.results_finalized_at) throw new AppError('RESULTS_NOT_FINALIZED');
      if (stored.results_published_at) {
        throw new AppError('RESULT_PUBLISHED', {
          details: [{ field: 'examId', issue: 'Results are published; the ranking is final.' }],
        });
      }
      const config = await effectiveConfig(repository, exam.id, stored);
      const inputs = await repository.rankingInputs(exam.id);

      const scored = inputs.filter((row) => row.result_status !== 'ABSENT' && row.score !== null);
      const rankInputs: RankInput[] = scored.map((row) => ({
        studentId: row.student_id,
        score: row.score ?? 0,
        level2Score: row.level2_score,
        level2Rank: row.level2_rank,
        categoryId: row.category_id,
        schoolId: row.school_id,
      }));
      const ranks = new Map(
        rankStudents(rankInputs, config.tieBreaker).map((rank) => [rank.studentId, rank]),
      );
      const rows = inputs.map((row) => {
        const rank = ranks.get(row.student_id);
        const result: FinalResult = rank
          ? outcomeOf(row.percentage ?? 0, config.qualifyingPercentage)
          : 'ABSENT';
        return {
          resultId: row.result_id,
          studentId: row.student_id,
          rank: rank?.rank ?? null,
          categoryRank: rank?.categoryRank ?? null,
          schoolRank: rank?.schoolRank ?? null,
          winnerType: winnerTypeFor(rank?.rank ?? null, config.winnerCount, config.runnerUpCount),
          result,
          categoryId: row.category_id,
          schoolId: row.school_id,
        };
      });
      const version = stored.ranking_version + 1;
      await repository.replaceRankings(caller.organizationId, exam.id, version, rows);
      await repository.stampRanking(exam.id, version, now);
      return {
        rankingVersion: version,
        ranked: rows.filter((row) => row.rank !== null).length,
        qualified: rows.filter((row) => row.result === 'QUALIFIED').length,
      };
    });
    await record(this.deps, {
      action: 'level3.ranking.calculated',
      outcome: 'success',
      resource: { type: 'exam', id: exam.id },
      metadata: outcome,
    });
    return outcome;
  }

  async list(principal: Principal, query: RankingListQuery) {
    const caller = callerOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, query.examId);
    const config = await effectiveConfig(this.repository, exam.id);
    const schoolId = caller.schoolId ?? query.schoolId ?? null;
    const { rows, total } = await this.repository.listRankings(exam.id, config.maximumMarks, {
      schoolId,
      categoryId: query.categoryId,
      search: query.search,
      ...toLimitOffset(query),
    });
    const summary = await this.repository.rankingSummary(exam.id, schoolId);
    return {
      items: rows.map((row) => ({
        rank: row.rank,
        categoryRank: row.category_rank,
        schoolRank: row.school_rank,
        studentId: row.student_id,
        studentName: row.student_name,
        rollNumber: row.roll_number,
        schoolName: row.school_name,
        category: row.category,
        score: row.score,
        maximumMarks: row.maximum_marks,
        percentage: row.percentage,
        result: row.result,
        winnerType: row.winner_type,
      })),
      pagination: buildPageMeta(query, total),
      summary: {
        ...summary,
        rankingVersion: config.rankingVersion === 0 ? null : config.rankingVersion,
        calculatedAt: isoOrNull(config.rankingCalculatedAt),
        status: config.rankingStatus,
      },
    };
  }

  // ==========================================================================================
  // Publish
  // ==========================================================================================

  async publish(principal: Principal, examId: string) {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, examId);
    const now = clock(this.deps);

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3ResultsRepository(trx);
      const stored = await repository.lockConfig(caller.organizationId, exam.id);
      if (stored.results_published_at) return { unchanged: true, published: 0, certificates: 0 };
      if (!stored.results_finalized_at) throw new AppError('RESULTS_NOT_FINALIZED');
      if (stored.ranking_status !== 'CALCULATED') {
        throw new AppError('RANKING_NOT_READY', {
          details: [
            {
              field: 'ranking',
              issue:
                stored.ranking_status === 'STALE'
                  ? 'The ranking is out of date after a correction. Recalculate it.'
                  : 'The ranking has not been calculated.',
            },
          ],
        });
      }
      if (await repository.hasProcessingImport(exam.id)) throw new AppError('IMPORT_IN_PROGRESS');
      const published = await repository.publishResultRows(exam.id, now);
      const candidates = await repository.certificateCandidates(exam.id, stored.certificate_types);
      const type = (candidate: (typeof candidates)[number]): CertificateType =>
        candidate.winner_type
          ? 'WINNER'
          : candidate.result === 'QUALIFIED'
            ? 'QUALIFIED'
            : 'PARTICIPATION';
      const certificates = await repository.issueCertificates(
        caller.organizationId,
        exam.id,
        candidates.map((candidate) => ({
          studentId: candidate.student_id,
          resultId: candidate.result_id,
          type: type(candidate),
          rank: candidate.rank,
          winnerType: candidate.winner_type,
        })),
        now.getUTCFullYear(),
      );
      await repository.stampPublished(exam.id, now, caller.userId);
      return { unchanged: false, published, certificates };
    });
    if (outcome.unchanged) return outcome;
    await record(this.deps, {
      action: 'level3.results.published',
      outcome: 'success',
      resource: { type: 'exam', id: exam.id },
      metadata: { published: outcome.published, certificates: outcome.certificates },
    });
    await this.announce(exam.id, exam.title);
    return outcome;
  }

  /** Students, winners and schools are told after the commit; a failure never undoes publishing. */
  private async announce(examId: string, examName: string): Promise<void> {
    try {
      const notifier = new Level3ResultsNotifier(this.deps.db, this.deps.logger);
      const recipients = await this.repository.recipients(examId);
      const bySchool = new Map<string, { took: number; qualified: number }>();
      for (const recipient of recipients) {
        const certificate = recipient.has_certificate
          ? ' Your certificate is available for download.'
          : '';
        if (recipient.result === 'ABSENT') {
          await notifier.student(recipient.student_id, {
            type: 'LEVEL_3_RESULT_PUBLISHED',
            title: 'Level 3 results published',
            message: 'The Level 3 results are published. You were marked absent for this exam.',
            examName,
            key: examId,
          });
        } else if (recipient.winner_type) {
          await notifier.student(recipient.student_id, {
            type: 'LEVEL_3_WINNER',
            title: 'Congratulations, Level 3 winner',
            message: `You secured ${WINNER_LABEL[recipient.winner_type] ?? 'a winner position'} in the Level 3 exam.${certificate}`,
            examName,
            key: examId,
          });
        } else {
          await notifier.student(recipient.student_id, {
            type: 'LEVEL_3_RESULT_PUBLISHED',
            title: 'Level 3 results published',
            message: `Your Level 3 exam result is now available.${certificate}`,
            examName,
            key: examId,
          });
        }
        if (recipient.school_id && recipient.result !== 'ABSENT') {
          const entry = bySchool.get(recipient.school_id) ?? { took: 0, qualified: 0 };
          entry.took += 1;
          if (recipient.result === 'QUALIFIED') entry.qualified += 1;
          bySchool.set(recipient.school_id, entry);
        }
      }
      for (const [schoolId, entry] of bySchool) {
        await notifier.school(schoolId, {
          type: 'LEVEL_3_RESULT_PUBLISHED',
          title: 'Level 3 results published',
          message: `Level 3 results are published. ${String(entry.took)} of your students took part and ${String(entry.qualified)} qualified.`,
          examName,
          key: examId,
        });
      }
    } catch (error) {
      this.deps.logger?.error({ err: error }, 'level 3 result announcements failed');
    }
  }

  // ==========================================================================================
  // Certificates (admin list)
  // ==========================================================================================

  async certificates(principal: Principal, query: CertificateListQuery) {
    const caller = callerOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, query.examId);
    const { rows, total } = await this.repository.listCertificates(exam.id, {
      schoolId: caller.schoolId,
      ...toLimitOffset(query),
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        certificateNumber: row.certificate_number,
        studentName: row.student_name,
        rollNumber: row.roll_number,
        type: row.certificate_type,
        status: row.status,
        rank: row.rank,
        issueDate: row.issue_date,
      })),
      pagination: buildPageMeta(query, total),
    };
  }
}
