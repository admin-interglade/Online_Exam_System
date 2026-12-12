import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { record } from '../level3/index.js';

import { renderCertificatePdf } from './level3-certificate.pdf.js';
import { Level3ResultsRepository } from './level3-results.repository.js';
import { achievementLabel, shortName } from './level3-results.rules.js';
import type { LeaderboardQuery } from './level3-results.schemas.js';
import type { ResultsDeps } from './level3-results.shared.js';

const NOT_PUBLISHED = 'Results will be available after official publication.';

/**
 * What students and the public see (docs/level3-results-api.md, decisions 13 and 14): the student's
 * own published result and certificate, the leaderboard (privacy by visibility), and the public
 * certificate verification. Nothing here reads a student id from the request.
 */
export class Level3ResultsStudentService {
  constructor(private readonly deps: ResultsDeps) {}

  private get repository() {
    return new Level3ResultsRepository(this.deps.db);
  }

  async result(principal: Principal) {
    const row = await this.repository.studentResult(principal.userId);
    if (!row) return { published: false, message: NOT_PUBLISHED };
    return {
      published: true,
      examId: row.exam_id,
      examName: row.exam_title,
      rollNumber: row.roll_number,
      score: row.score,
      maximumMarks: row.maximum_marks,
      percentage: row.percentage,
      rank: row.rank,
      categoryRank: row.category_rank,
      result: row.result ?? (row.score === null ? ('ABSENT' as const) : ('NOT_QUALIFIED' as const)),
      winnerType: row.winner_type,
      certificateAvailable: row.certificate_available,
    };
  }

  async certificate(principal: Principal) {
    const certificate = await this.repository.certificateOfStudent(principal.userId);
    if (!certificate) throw AppError.notFound('certificate');
    const file = await this.render(certificate);
    await record(this.deps, {
      action: 'level3.certificate.downloaded',
      outcome: 'success',
      resource: { type: 'level3-certificate', id: certificate.id },
      metadata: { studentId: principal.userId },
    });
    return file;
  }

  private async render(
    certificate: Awaited<ReturnType<Level3ResultsRepository['certificateByNumber']>>,
  ) {
    if (!certificate) throw AppError.notFound('certificate');
    const issued = new Date(`${certificate.issue_date}T00:00:00Z`);
    const body = await renderCertificatePdf({
      certificate,
      verifyUrl: `${this.deps.publicBaseUrl}/certificates/verify/${certificate.certificate_number}`,
      issueDateLabel: new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'long',
        timeZone: 'UTC',
      }).format(issued),
    });
    return {
      fileName: `certificate-${certificate.certificate_number}.pdf`,
      contentType: 'application/pdf',
      body,
    };
  }

  // ==========================================================================================
  // Leaderboard
  // ==========================================================================================

  async studentLeaderboard(principal: Principal, query: LeaderboardQuery) {
    const organizationId = await this.repository.studentOrganization(principal.userId);
    const exam = await this.repository.leaderboardExam(query.examId);
    if (!organizationId || !exam || exam.organization_id !== organizationId) {
      throw AppError.notFound('exam');
    }
    if (exam.visibility === 'NONE') throw new AppError('LEADERBOARD_HIDDEN');
    return this.page(query, exam.published, false);
  }

  async publicLeaderboard(query: LeaderboardQuery) {
    const exam = await this.repository.leaderboardExam(query.examId);
    // Anything but a published, public leaderboard is "not found": nothing leaks.
    if (!exam || exam.visibility !== 'PUBLIC' || !exam.published)
      throw AppError.notFound('leaderboard');
    return this.page(query, true, true);
  }

  private async page(query: LeaderboardQuery, published: boolean, anonymize: boolean) {
    if (!published) return { items: [], pagination: buildPageMeta(query, 0) };
    const { rows, total } = await this.repository.leaderboard(query.examId, ...limits(query));
    return {
      items: rows.map((row) => ({
        rank: row.rank,
        studentName: anonymize ? shortName(row.student_name) : row.student_name,
        schoolName: row.school_name,
        score: row.score,
        category: row.category,
        winnerType: row.winner_type,
      })),
      pagination: buildPageMeta(query, total),
    };
  }

  // ==========================================================================================
  // Public certificate verification
  // ==========================================================================================

  async verifyCertificate(certificateNumber: string) {
    const certificate = await this.repository.certificateByNumber(certificateNumber.toUpperCase());
    if (!certificate) {
      return {
        valid: false,
        status: 'NOT_FOUND' as const,
        certificateNumber: null,
        studentName: null,
        examName: null,
        level: null,
        achievement: null,
        rank: null,
        issueDate: null,
      };
    }
    return {
      valid: certificate.status === 'ISSUED',
      status: certificate.status === 'ISSUED' ? ('VALID' as const) : ('REVOKED' as const),
      certificateNumber: certificate.certificate_number,
      studentName: shortName(certificate.student_name),
      examName: certificate.exam_title,
      level: certificate.level_name,
      achievement: achievementLabel({
        type: certificate.certificate_type,
        winnerType: certificate.winner_type,
      }),
      rank: certificate.rank,
      issueDate: certificate.issue_date,
    };
  }
}

function limits(query: LeaderboardQuery): [number, number] {
  const { limit, offset } = toLimitOffset(query);
  return [limit, offset];
}
