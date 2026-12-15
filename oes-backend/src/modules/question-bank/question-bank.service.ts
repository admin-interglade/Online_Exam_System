import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { QuestionBankRepository } from './question-bank.repository.js';
import {
  DIFFICULTIES,
  EDITABLE_FIELDS,
  type EditableField,
  lockedFields,
  parseTopicFilter,
  QUESTION_BANK_LIMITS,
  REVIEW_STATUSES,
  type ReviewStatus,
  reviewTransition,
  SKIP_REASONS,
} from './question-bank.rules.js';
import type {
  ListQuestionsQuery,
  QuestionDetailDto,
  QuestionOptionsDto,
  QuestionSummaryDto,
  ReviewQuestionsBody,
  ReviewResultDto,
  UpdateQuestionBody,
} from './question-bank.schemas.js';

export interface QuestionBankDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
}

const STALE = 'This question was changed by someone else. Reload it and try again.';

type SummaryRow = Awaited<ReturnType<QuestionBankRepository['list']>>['rows'][number];

const textOf = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);

function toSummary(row: SummaryRow): QuestionSummaryDto {
  const metadata = row.metadata;
  return {
    id: row.id,
    stemPreview: row.stem.slice(0, QUESTION_BANK_LIMITS.stemPreviewLength),
    type: row.type,
    category:
      row.category_id && row.category_name
        ? { id: row.category_id, name: row.category_name }
        : null,
    examLevel:
      row.exam_level_id && row.level_name ? { id: row.exam_level_id, name: row.level_name } : null,
    difficulty: row.difficulty,
    topic: row.topic,
    marks: Number(row.default_marks),
    reviewStatus: row.review_status,
    isActive: row.is_active,
    importId: textOf(metadata.importId),
    similarity: textOf(metadata.similarity),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Body field → column. `expectedUpdatedAt` is not a column. */
function changedFields(body: UpdateQuestionBody): EditableField[] {
  return EDITABLE_FIELDS.filter((field) => body[field] !== undefined);
}

/**
 * Question bank review for Portal and Organization Admins: list and read questions, correct them
 * before approval, and approve or reject them in bulk. Approved questions become usable by exam
 * templates and the exam runner; nothing here weakens those checks.
 */
export class QuestionBankService {
  constructor(private readonly deps: QuestionBankDeps) {}

  private organizationOf(principal: Principal): string {
    return requireTenant(principal).organizationId;
  }

  async list(principal: Principal, query: ListQuestionsQuery) {
    const topics = parseTopicFilter(query.topic);
    if (topics.length > QUESTION_BANK_LIMITS.maxTopicFilters) {
      throw AppError.validation([
        {
          field: 'topic',
          issue: `Filter by at most ${String(QUESTION_BANK_LIMITS.maxTopicFilters)} topics.`,
        },
      ]);
    }
    const { rows, total } = await new QuestionBankRepository(this.deps.db).list(
      this.organizationOf(principal),
      {
        reviewStatus: query.reviewStatus,
        categoryId: query.categoryId,
        examLevelId: query.examLevelId,
        usableAtLevelId: query.usableAtLevelId,
        difficulty: query.difficulty,
        topics,
        importId: query.importId,
        q: query.q,
        isActive: query.isActive,
      },
      toLimitOffset(query),
    );
    return { items: rows.map(toSummary), pagination: buildPageMeta(query, total) };
  }

  async options(principal: Principal): Promise<QuestionOptionsDto> {
    const organizationId = this.organizationOf(principal);
    const repository = new QuestionBankRepository(this.deps.db);
    const [categories, levels, topics, counts] = await Promise.all([
      repository.listCategories(organizationId),
      repository.listLevels(organizationId),
      repository.listTopics(organizationId, QUESTION_BANK_LIMITS.maxTopicOptions),
      repository.statusCounts(organizationId),
    ]);
    const statusCounts = Object.fromEntries(REVIEW_STATUSES.map((status) => [status, 0])) as Record<
      ReviewStatus,
      number
    >;
    for (const row of counts) statusCounts[row.review_status] = Number(row.count);
    const ref = (row: { id: string; code: string; name: string; is_active: boolean }) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      isActive: row.is_active,
    });
    return {
      categories: categories.map(ref),
      examLevels: levels.map(ref),
      topics,
      reviewStatuses: [...REVIEW_STATUSES],
      difficulties: [...DIFFICULTIES],
      statusCounts,
    };
  }

  async get(principal: Principal, id: string): Promise<QuestionDetailDto> {
    return this.load(new QuestionBankRepository(this.deps.db), this.organizationOf(principal), id);
  }

  private async load(
    repository: QuestionBankRepository,
    organizationId: string,
    id: string,
  ): Promise<QuestionDetailDto> {
    const row = await repository.findById(organizationId, id);
    if (!row) throw AppError.notFound('question');
    const options = await repository.listOptions(row.id);
    const imageUrl = textOf(row.metadata.imageUrl);
    return {
      ...toSummary(row),
      stem: row.stem,
      explanation: row.explanation,
      answerKey: row.type === 'NUMERIC' || row.type === 'SHORT_TEXT' ? row.answer_key : null,
      options: options.map((option) => ({
        position: option.position,
        label: option.label,
        isCorrect: option.is_correct,
      })),
      imageUrl: imageUrl?.startsWith('https://') ? imageUrl : null,
      hasStoredImage: row.media_storage_key !== null,
      review: {
        reviewedBy: row.reviewed_by
          ? { id: row.reviewed_by, name: row.reviewer_name ?? row.reviewer_email ?? 'Unknown' }
          : null,
        reviewedAt: row.reviewed_at?.toISOString() ?? null,
        reason: row.review_reason,
      },
      editableFields: row.review_status === 'APPROVED' ? ['isActive'] : [...EDITABLE_FIELDS],
    };
  }

  /**
   * Corrects a question. Before approval every field may change; an approved question may only
   * be activated or deactivated (409 QUESTION_REVIEW_LOCKED otherwise), because papers and
   * evaluation read its text and answer key live.
   */
  async update(
    principal: Principal,
    id: string,
    body: UpdateQuestionBody,
  ): Promise<QuestionDetailDto> {
    const organizationId = this.organizationOf(principal);
    const fields = changedFields(body);
    const detail = await withTransaction(this.deps.db, async (trx) => {
      const repository = new QuestionBankRepository(trx);
      const current = await repository.lockOne(organizationId, id);
      if (!current) throw AppError.notFound('question');
      if (new Date(body.expectedUpdatedAt).getTime() !== current.updated_at.getTime()) {
        throw AppError.conflict(STALE);
      }
      const locked = lockedFields(current.review_status, fields);
      if (locked.length > 0) {
        throw new AppError('QUESTION_REVIEW_LOCKED', {
          details: locked.map((field) => ({
            field,
            issue: 'Approved questions cannot change; only isActive can.',
          })),
        });
      }
      if (body.examLevelId) {
        const level = await repository.findLevel(organizationId, body.examLevelId);
        if (!level?.is_active) {
          throw AppError.validation([
            { field: 'examLevelId', issue: 'Choose an active exam level.' },
          ]);
        }
      }
      await repository.update(id, {
        ...(body.stem !== undefined ? { stem: body.stem } : {}),
        ...(body.explanation !== undefined ? { explanation: body.explanation } : {}),
        ...(body.difficulty !== undefined ? { difficulty: body.difficulty } : {}),
        ...(body.topic !== undefined ? { topic: body.topic } : {}),
        ...(body.examLevelId !== undefined ? { exam_level_id: body.examLevelId } : {}),
        ...(body.marks !== undefined ? { default_marks: body.marks } : {}),
        ...(body.isActive !== undefined ? { is_active: body.isActive } : {}),
        updated_by: principal.userId,
      });
      return this.load(repository, organizationId, id);
    });
    await this.deps.audit.record({
      action: 'question-bank.question.updated',
      outcome: 'success',
      resource: { type: 'question', id },
      metadata: { fields, reviewStatus: detail.reviewStatus },
    });
    return detail;
  }

  /**
   * Approves or rejects questions in one transaction. Each question is updated or skipped with a
   * reason (already in that status, approved and therefore locked, or not found in the caller's
   * organization); one bad id never blocks the others.
   */
  async review(principal: Principal, body: ReviewQuestionsBody): Promise<ReviewResultDto> {
    const organizationId = this.organizationOf(principal);
    const ids = body.questionIds.map((id) => id.toLowerCase());
    const reason = body.reason ?? null;
    const results = await withTransaction(this.deps.db, async (trx) => {
      const repository = new QuestionBankRepository(trx);
      const found = new Map(
        (await repository.lockMany(organizationId, ids)).map((row) => [row.id, row.review_status]),
      );
      const outcomes: ReviewResultDto['results'] = [];
      const toUpdate: string[] = [];
      let next: 'APPROVED' | 'REJECTED' | null = null;
      for (const questionId of ids) {
        const status = found.get(questionId);
        if (status === undefined) {
          outcomes.push({
            questionId,
            outcome: 'SKIPPED',
            reviewStatus: null,
            skipReason: 'NOT_FOUND',
            message: SKIP_REASONS.NOT_FOUND,
          });
          continue;
        }
        const transition = reviewTransition(status, body.decision);
        if (!transition.ok) {
          outcomes.push({
            questionId,
            outcome: 'SKIPPED',
            reviewStatus: status,
            skipReason: transition.reason,
            message: SKIP_REASONS[transition.reason],
          });
          continue;
        }
        next = transition.next;
        toUpdate.push(questionId);
        outcomes.push({
          questionId,
          outcome: 'UPDATED',
          reviewStatus: transition.next,
          skipReason: null,
          message: null,
        });
      }
      if (next) {
        await repository.applyReview(toUpdate, { status: next, userId: principal.userId, reason });
      }
      return outcomes;
    });

    const action =
      body.decision === 'APPROVE'
        ? 'question-bank.question.approved'
        : 'question-bank.question.rejected';
    for (const result of results) {
      if (result.outcome !== 'UPDATED') continue;
      await this.deps.audit.record({
        action,
        outcome: 'success',
        resource: { type: 'question', id: result.questionId },
        metadata: { reviewStatus: result.reviewStatus, ...(reason ? { reason } : {}) },
      });
    }
    const updatedCount = results.filter((result) => result.outcome === 'UPDATED').length;
    return {
      decision: body.decision,
      updatedCount,
      skippedCount: results.length - updatedCount,
      results,
    };
  }
}
