import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { withTransaction } from '../../database/transaction.js';
import { LevelEligibilityRepository } from '../level-eligibility/level-eligibility.repository.js';

import { Level3Notifier } from './level3.notifier.js';
import {
  type CandidateRow,
  type ConfigRow,
  Level3Repository,
  type ShortlistRowIn,
} from './level3.repository.js';
import {
  isShortlisted,
  normalizeCriteria,
  sameCriteria,
  type ShortlistCriteria,
} from './level3.rules.js';
import type { GenerateBody, SaveConfigBody, ShortlistQuery } from './level3.schemas.js';
import {
  callerOf,
  centralOf,
  clock,
  iso,
  type Level3Deps,
  level3Exam,
  record,
  toNumber,
} from './level3.shared.js';

/**
 * The Level 3 shortlist (docs/level3-api.md, decisions 1 to 4): configuration, generation from
 * the finalized Level 2 results, listing and publication. The server decides everything: the
 * frontend only sends the criteria.
 */
export class Level3ShortlistService {
  private readonly notifier: Level3Notifier;

  constructor(private readonly deps: Level3Deps) {
    this.notifier = new Level3Notifier(deps.db, deps.logger);
  }

  private async level2Exam(
    repository: Level3Repository,
    organizationId: string,
    level3: { category_id: string },
    level2ExamId: string,
  ) {
    const exam = await repository.exam(organizationId, level2ExamId);
    if (!exam) throw AppError.notFound('Level 2 exam');
    if (exam.level_sequence !== 2) {
      throw AppError.validation([{ field: 'level2ExamId', issue: 'This is not a Level 2 exam.' }]);
    }
    if (exam.category_id !== level3.category_id) {
      throw AppError.validation([
        { field: 'level2ExamId', issue: 'The Level 2 exam is of another category.' },
      ]);
    }
    return exam;
  }

  // ==========================================================================================
  // Configuration
  // ==========================================================================================

  async getConfig(principal: Principal, examId: string) {
    const caller = centralOf(principal);
    const repository = new Level3Repository(this.deps.db);
    const exam = await level3Exam(repository, caller.organizationId, examId);
    const config = await repository.config(examId);
    const level2 = config?.level2_exam_id
      ? await repository.exam(caller.organizationId, config.level2_exam_id)
      : undefined;
    const publication = config?.level2_exam_id
      ? await repository.level2Publication(config.level2_exam_id)
      : null;
    return {
      examId,
      examName: exam.title,
      level2ExamId: config?.level2_exam_id ?? null,
      level2ExamName: level2?.title ?? null,
      level2ResultsPublished: publication
        ? publication.published > 0 && publication.provisional === 0
        : false,
      criteria: config?.criteria ?? {},
      criteriaVersion: config?.criteria_version ?? 0,
      attendanceConfirmation: {
        opensAt: iso(config?.confirmation_opens_at ?? null),
        closesAt: iso(config?.confirmation_closes_at ?? null),
      },
      shortlistPublishedAt: iso(config?.shortlist_published_at ?? null),
      admitCardsPublishedAt: iso(config?.admit_cards_published_at ?? null),
    };
  }

  async saveConfig(principal: Principal, body: SaveConfigBody) {
    const caller = centralOf(principal);
    const window = body.attendanceConfirmation;
    const opensAt = window?.opensAt ? new Date(window.opensAt) : null;
    const closesAt = window?.closesAt ? new Date(window.closesAt) : null;
    if (opensAt && closesAt && opensAt >= closesAt) {
      throw AppError.validation([
        {
          field: 'attendanceConfirmation.closesAt',
          issue: 'The confirmation window must close after it opens.',
        },
      ]);
    }
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      const exam = await level3Exam(repository, caller.organizationId, body.examId);
      await this.level2Exam(repository, caller.organizationId, exam, body.level2ExamId);
      const config = await repository.lockConfig(caller.organizationId, body.examId);
      const criteria = normalizeCriteria(body.criteria);
      const changed =
        config.criteria_version === 0 ||
        config.level2_exam_id !== body.level2ExamId ||
        !sameCriteria(config.criteria, criteria);
      await repository.saveConfig(body.examId, {
        level2ExamId: body.level2ExamId,
        criteria,
        criteriaVersion: config.criteria_version + (changed ? 1 : 0),
        opensAt,
        closesAt,
        updatedBy: caller.userId,
      });
    });
    await record(this.deps, {
      action: 'level3.shortlist.config-saved',
      outcome: 'success',
      resource: { type: 'exam', id: body.examId },
      metadata: { level2ExamId: body.level2ExamId, criteria: normalizeCriteria(body.criteria) },
    });
    return this.getConfig(principal, body.examId);
  }

  // ==========================================================================================
  // Generation
  // ==========================================================================================

  async generate(principal: Principal, body: GenerateBody) {
    const caller = centralOf(principal);
    const repository = new Level3Repository(this.deps.db);
    const level3 = await level3Exam(repository, caller.organizationId, body.level3ExamId);
    const level2 = await this.level2Exam(
      repository,
      caller.organizationId,
      level3,
      body.level2ExamId,
    );
    const publication = await repository.level2Publication(level2.id);
    if (publication.published === 0 || publication.provisional > 0) {
      throw new AppError('LEVEL2_NOT_PUBLISHED');
    }
    const criteria: ShortlistCriteria = normalizeCriteria(body.criteria);

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repo = new Level3Repository(trx);
      const config = await repo.lockConfig(caller.organizationId, level3.id);
      const identical =
        config.criteria_version > 0 &&
        config.level2_exam_id === level2.id &&
        sameCriteria(config.criteria, criteria);
      const version = identical ? config.criteria_version : config.criteria_version + 1;
      if (!identical) {
        await repo.saveConfig(level3.id, {
          level2ExamId: level2.id,
          criteria,
          criteriaVersion: version,
          opensAt: config.confirmation_opens_at,
          closesAt: config.confirmation_closes_at,
          updatedBy: caller.userId,
        });
      }

      const candidates = await repo.level2Candidates(level2.id);
      const existing = new Map(
        (await repo.shortlists(level3.id)).map((row) => [row.student_id, row]),
      );
      const allocated = await repo.studentsWithActiveAllocation(level3.id);

      const changes: ShortlistRowIn[] = [];
      let blockedByAllocation = 0;
      let shortlisted = 0;
      let qualified = 0;
      const shortlistedCandidates: CandidateRow[] = [];
      for (const candidate of candidates) {
        if (candidate.qualified) qualified += 1;
        const wanted = isShortlisted(
          {
            qualified: candidate.qualified,
            score: candidate.score,
            rank: candidate.rank,
            categoryId: candidate.category_id,
          },
          criteria,
        );
        const before = existing.get(candidate.student_id);
        let status: 'SHORTLISTED' | 'NOT_SHORTLISTED' = wanted ? 'SHORTLISTED' : 'NOT_SHORTLISTED';
        if (!wanted && allocated.has(candidate.student_id)) {
          // An allocated student is never dropped silently: the row stays as it is.
          status = 'SHORTLISTED';
          blockedByAllocation += 1;
        }
        if (status === 'SHORTLISTED') {
          shortlisted += 1;
          shortlistedCandidates.push(candidate);
        }
        const row: ShortlistRowIn = {
          organizationId: caller.organizationId,
          examId: level3.id,
          studentId: candidate.student_id,
          schoolId: candidate.school_id,
          attemptId: candidate.attempt_id,
          score: candidate.score,
          rank: candidate.rank,
          percentile: candidate.percentile,
          qualification: candidate.qualified ? 'QUALIFIED' : 'NOT_QUALIFIED',
          status,
          criteriaVersion: version,
        };
        const same =
          before &&
          before.shortlist_status === row.status &&
          before.qualification_status === row.qualification &&
          before.level2_rank === row.rank &&
          Number(before.level2_score) === Math.round(row.score * 100) / 100 &&
          before.criteria_version === row.criteriaVersion;
        if (!same) changes.push(row);
      }
      await repo.upsertShortlists(changes);

      // Shortlisted students become eligible for Level 3 (idempotent, one row per exam).
      const eligibilities = new LevelEligibilityRepository(trx);
      for (const candidate of shortlistedCandidates) {
        await eligibilities.insertEligibility({
          organizationId: caller.organizationId,
          studentId: candidate.student_id,
          sourceExamId: level2.id,
          sourceAttemptId: candidate.attempt_id,
          sourceLevelId: level2.exam_level_id,
          targetExamId: level3.id,
          targetLevelId: level3.exam_level_id,
          origin: 'QUALIFICATION',
          qualifiedAt: candidate.evaluated_at,
          publishedAt: candidate.published_at,
          expiresAt: level3.ends_at,
          reason: null,
          createdBy: null,
        });
      }

      return {
        version,
        unchanged: identical && changes.length === 0,
        changed: changes.length,
        publishedBefore: config.shortlist_published_at !== null,
        total: candidates.length,
        qualified,
        shortlisted,
        blockedByAllocation,
      };
    });

    if (!outcome.unchanged) {
      await record(this.deps, {
        action: outcome.publishedBefore
          ? 'level3.shortlist.changed-after-publication'
          : 'level3.shortlist.generated',
        outcome: 'success',
        resource: { type: 'exam', id: level3.id },
        metadata: {
          level2ExamId: level2.id,
          criteria,
          criteriaVersion: outcome.version,
          totalCandidates: outcome.total,
          shortlisted: outcome.shortlisted,
          changedRows: outcome.changed,
        },
      });
    }
    return {
      examId: level3.id,
      totalCandidates: outcome.total,
      qualified: outcome.qualified,
      shortlisted: outcome.shortlisted,
      notShortlisted: outcome.total - outcome.shortlisted,
      blockedByAllocation: outcome.blockedByAllocation,
      criteriaVersion: outcome.version,
      unchanged: outcome.unchanged,
    };
  }

  // ==========================================================================================
  // Listing
  // ==========================================================================================

  async list(principal: Principal, query: ShortlistQuery) {
    const caller = callerOf(principal);
    const repository = new Level3Repository(this.deps.db);
    await level3Exam(repository, caller.organizationId, query.examId);
    const config: ConfigRow | undefined = await repository.config(query.examId);
    const { limit, offset } = toLimitOffset(query);
    const page = await repository.listShortlist(query.examId, {
      schoolId: caller.schoolId,
      search: query.search,
      city: query.city,
      status: query.status,
      qualification: query.qualification,
      sort: query.sort,
      limit,
      offset,
    });
    const counts = await repository.shortlistCounts(query.examId, caller.schoolId);
    let candidates = counts.shortlisted + counts.notShortlisted;
    let qualifiedLive = counts.qualified;
    if (config?.level2_exam_id) {
      const live = (await repository.level2Candidates(config.level2_exam_id)).filter(
        (row) => !caller.schoolId || row.school_id === caller.schoolId,
      );
      candidates = live.length;
      qualifiedLive = live.filter((row) => row.qualified).length;
    }
    return {
      summary: {
        level2Candidates: candidates,
        qualified: qualifiedLive,
        shortlisted: counts.shortlisted,
        notShortlisted: counts.notShortlisted,
        pending: Math.max(qualifiedLive - counts.qualified, 0),
      },
      items: page.rows.map((row) => ({
        id: row.id,
        studentId: row.student_id,
        studentName: row.student_name,
        applicationNumber: row.application_number,
        schoolId: row.school_id,
        schoolName: row.school_name,
        city: row.city,
        level2Score: toNumber(row.level2_score),
        level2Rank: row.level2_rank,
        level2Percentile: toNumber(row.level2_percentile),
        qualificationStatus: row.qualification_status,
        shortlistStatus: row.shortlist_status,
        criteriaVersion: row.criteria_version,
        allocation:
          row.allocation_id && row.roll_number
            ? { allocationId: row.allocation_id, rollNumber: row.roll_number }
            : null,
      })),
      pagination: buildPageMeta(query, page.total),
    };
  }

  // ==========================================================================================
  // Publication
  // ==========================================================================================

  /** Publishes the shortlist: stamps it and notifies the shortlisted students and their schools. */
  async publish(principal: Principal, examId: string) {
    const caller = centralOf(principal);
    const now = clock(this.deps);
    const prepared = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      const exam = await level3Exam(repository, caller.organizationId, examId);
      const config = await repository.lockConfig(caller.organizationId, examId);
      if (config.criteria_version === 0) {
        throw AppError.conflict('Generate the shortlist before publishing it.');
      }
      const publishedAt = config.shortlist_published_at ?? now;
      if (!config.shortlist_published_at) await repository.stampShortlistPublished(examId, now);
      const pending = await repository.unnotifiedShortlisted(examId, config.criteria_version);
      return { exam, publishedAt, version: config.criteria_version, pending };
    });

    const bySchool = new Map<string, number>();
    const notified: string[] = [];
    const repository = new Level3Repository(this.deps.db);
    for (const row of prepared.pending) {
      await this.notifier.student(row.student_id, {
        type: 'LEVEL_3_SHORTLISTED',
        title: 'You are shortlisted for Level 3',
        message: `Congratulations! You are shortlisted for the in-person Level 3 exam: ${prepared.exam.title}. Your venue and slot will be shared with you soon.`,
        examName: prepared.exam.title,
        key: `${examId}:${String(prepared.version)}`,
      });
      notified.push(row.id);
      const schoolId = (await repository.student(row.student_id))?.school_id;
      if (schoolId) bySchool.set(schoolId, (bySchool.get(schoolId) ?? 0) + 1);
    }
    await repository.markNotified(notified, prepared.version);
    for (const [schoolId, count] of bySchool) {
      await this.notifier.school(schoolId, {
        type: 'LEVEL_3_SHORTLISTED',
        title: `${String(count)} of your students shortlisted for Level 3`,
        message: `${String(count)} students of your school were shortlisted for the Level 3 exam: ${prepared.exam.title}.`,
        examName: prepared.exam.title,
        key: `${examId}:${String(prepared.version)}`,
      });
    }
    await record(this.deps, {
      action: 'level3.shortlist.published',
      outcome: 'success',
      resource: { type: 'exam', id: examId },
      metadata: { notified: notified.length, criteriaVersion: prepared.version },
    });
    return {
      examId,
      notified: notified.length,
      publishedAt: prepared.publishedAt.toISOString(),
    };
  }
}
