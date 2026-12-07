import type { Kysely } from 'kysely';

import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { AdminExamsRepository } from './admin-exams.repository.js';
import type {
  CreateExamBody,
  ExamConfigurationDto,
  UpdateExamBody,
} from './admin-exams.schemas.js';

export interface AdminExamsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
}

/** Request fields that configure the category's practice limit, not the exam itself. */
const PRACTICE_FIELDS: readonly string[] = ['practiceDailyLimit', 'practiceLimitEnabled'];

/** Exams in these statuses are finished: their configuration is no longer changed. */
const LOCKED_STATUSES: readonly string[] = ['CLOSED', 'ARCHIVED'];

type Row = NonNullable<Awaited<ReturnType<AdminExamsRepository['findById']>>>;

function toDto(row: Row): ExamConfigurationDto {
  const own = row.age_min !== null && row.age_max !== null;
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    description: row.description,
    status: row.status,
    categoryId: row.category_id,
    category: {
      id: row.category_id,
      name: row.category_name,
      active: row.category_is_active,
      minAge: row.category_min_age,
      maxAge: row.category_max_age,
      minGrade: row.category_min_grade,
      maxGrade: row.category_max_grade,
    },
    examLevelId: row.exam_level_id,
    minAge: row.age_min,
    maxAge: row.age_max,
    effectiveAgeRange: own
      ? { minAge: row.age_min ?? 0, maxAge: row.age_max ?? 0 }
      : { minAge: row.category_min_age, maxAge: row.category_max_age },
    durationMinutes: row.duration_minutes,
    totalMarks: Number(row.total_marks),
    passMarks: row.pass_marks === null ? null : Number(row.pass_marks),
    practiceDailyLimit: row.practice_daily_limit,
    practiceLimitEnabled: row.practice_limit_enabled ?? false,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const invalid = (field: string, issue: string): ErrorDetail => ({ field, issue });

/**
 * Exam configuration for Portal Admins (R20-R22): read an exam with its age eligibility, create
 * a DRAFT exam and change its configuration. An exam belongs to one category, which must be
 * active when it is assigned; the exam's own ages may only narrow the category's range.
 */
export class AdminExamsService {
  constructor(private readonly deps: AdminExamsDeps) {}

  private organizationOf(principal: Principal): string {
    return requireTenant(principal).organizationId;
  }

  /** R20. */
  async get(principal: Principal, id: string): Promise<ExamConfigurationDto> {
    const row = await new AdminExamsRepository(this.deps.db).findById(
      this.organizationOf(principal),
      id,
    );
    if (!row) throw AppError.notFound('exam');
    return toDto(row);
  }

  /** The category must exist and be active to receive an exam. */
  private async assertAssignable(
    repository: AdminExamsRepository,
    organizationId: string,
    categoryId: string,
  ) {
    const category = await repository.findCategory(organizationId, categoryId);
    if (!category) throw AppError.validation([invalid('categoryId', 'is not a known category')]);
    if (!category.is_active) {
      throw new AppError('CONFLICT', {
        message: 'This category is inactive and cannot be assigned to an exam.',
        details: [invalid('categoryId', 'This category is inactive. Choose an active category.')],
      });
    }
    return category;
  }

  private assertAgesWithinCategory(
    ages: { minAge: number | null; maxAge: number | null },
    category: { min_age: number; max_age: number; name: string },
  ): void {
    const { minAge, maxAge } = ages;
    if (minAge === null || maxAge === null) return;
    const details: ErrorDetail[] = [];
    const bounds = `${category.name} covers ages ${String(category.min_age)}–${String(category.max_age)}`;
    if (minAge < category.min_age) {
      details.push(invalid('minAge', `Below the category's minimum age. ${bounds}.`));
    }
    if (maxAge > category.max_age) {
      details.push(invalid('maxAge', `Above the category's maximum age. ${bounds}.`));
    }
    if (details.length > 0) throw AppError.validation(details);
  }

  private assertMarks(totalMarks: number, passMarks: number | null): void {
    if (passMarks !== null && passMarks > totalMarks) {
      throw AppError.validation([invalid('passMarks', 'cannot be higher than the total marks')]);
    }
  }

  /** R21. */
  async create(principal: Principal, body: CreateExamBody): Promise<ExamConfigurationDto> {
    const organizationId = this.organizationOf(principal);
    const minAge = body.minAge ?? null;
    const maxAge = body.maxAge ?? null;
    const passMarks = body.passMarks ?? null;
    this.assertMarks(body.totalMarks, passMarks);

    let created: ExamConfigurationDto;
    try {
      created = await withTransaction(this.deps.db, async (trx) => {
        const repository = new AdminExamsRepository(trx);
        const category = await this.assertAssignable(repository, organizationId, body.categoryId);
        if (!(await repository.levelExists(organizationId, body.examLevelId))) {
          throw AppError.validation([invalid('examLevelId', 'is not a known exam level')]);
        }
        this.assertAgesWithinCategory({ minAge, maxAge }, category);
        const id = await repository.insert({
          organization_id: organizationId,
          category_id: body.categoryId,
          exam_level_id: body.examLevelId,
          code: body.code,
          title: body.title,
          description: body.description ?? null,
          age_min: minAge,
          age_max: maxAge,
          duration_minutes: body.durationMinutes,
          total_marks: body.totalMarks,
          pass_marks: passMarks,
          created_by: principal.userId,
          updated_by: principal.userId,
        });
        const row = await repository.findById(organizationId, id);
        if (!row) throw AppError.notFound('exam');
        return toDto(row);
      });
    } catch (error) {
      throw this.mapUnique(error);
    }
    await this.deps.audit.record({
      action: 'exams.exam.created',
      outcome: 'success',
      resource: { type: 'exam', id: created.id },
      metadata: { code: created.code, categoryId: created.categoryId },
    });
    return created;
  }

  /** R22. */
  async update(
    principal: Principal,
    id: string,
    body: UpdateExamBody,
  ): Promise<ExamConfigurationDto> {
    const organizationId = this.organizationOf(principal);
    const fields = Object.keys(body).filter((key) => key !== 'expectedUpdatedAt');
    const practiceSent = fields.some((field) => PRACTICE_FIELDS.includes(field));
    const examFieldsChanged = fields.some((field) => !PRACTICE_FIELDS.includes(field));
    const updated = await withTransaction(this.deps.db, async (trx) => {
      const repository = new AdminExamsRepository(trx);
      const locked = await repository.lockById(organizationId, id);
      if (!locked) throw AppError.notFound('exam');
      if (
        body.expectedUpdatedAt !== undefined &&
        new Date(body.expectedUpdatedAt).getTime() !== locked.updated_at.getTime()
      ) {
        throw AppError.conflict(
          'This exam was changed by someone else. Reload it to see the latest configuration.',
        );
      }
      if (examFieldsChanged && LOCKED_STATUSES.includes(locked.status)) {
        throw AppError.conflict(
          'This exam is closed or archived, so its configuration can no longer be changed.',
        );
      }
      const row = await repository.findById(organizationId, id);
      if (!row) throw AppError.notFound('exam');

      const categoryChanged = body.categoryId !== undefined && body.categoryId !== row.category_id;
      const category = categoryChanged
        ? await this.assertAssignable(repository, organizationId, body.categoryId ?? '')
        : { min_age: row.category_min_age, max_age: row.category_max_age, name: row.category_name };
      if (
        body.examLevelId !== undefined &&
        body.examLevelId !== row.exam_level_id &&
        !(await repository.levelExists(organizationId, body.examLevelId))
      ) {
        throw AppError.validation([invalid('examLevelId', 'is not a known exam level')]);
      }

      const agesSent = body.minAge !== undefined;
      const ages = {
        minAge: agesSent ? (body.minAge ?? null) : row.age_min,
        maxAge: agesSent ? (body.maxAge ?? null) : row.age_max,
      };
      if (agesSent || categoryChanged) this.assertAgesWithinCategory(ages, category);
      this.assertMarks(
        body.totalMarks ?? Number(row.total_marks),
        body.passMarks !== undefined
          ? body.passMarks
          : row.pass_marks === null
            ? null
            : Number(row.pass_marks),
      );

      if (practiceSent) {
        const enabled =
          body.practiceLimitEnabled ??
          (body.practiceDailyLimit !== undefined ? true : (row.practice_limit_enabled ?? false));
        const dailyLimit =
          body.practiceDailyLimit !== undefined
            ? body.practiceDailyLimit
            : row.practice_daily_limit;
        if (enabled && dailyLimit === null) {
          throw AppError.validation([
            {
              field: 'practiceDailyLimit',
              issue: 'Enter the daily limit to switch the override on.',
            },
          ]);
        }
        await repository.upsertPracticeLimit(organizationId, body.categoryId ?? row.category_id, {
          daily_limit: dailyLimit,
          limit_enabled: enabled,
          updated_by: principal.userId,
        });
      }
      if (examFieldsChanged) {
        await repository.update(organizationId, id, {
          ...(categoryChanged ? { category_id: body.categoryId ?? row.category_id } : {}),
          ...(body.examLevelId !== undefined ? { exam_level_id: body.examLevelId } : {}),
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(agesSent ? { age_min: ages.minAge, age_max: ages.maxAge } : {}),
          ...(body.durationMinutes !== undefined ? { duration_minutes: body.durationMinutes } : {}),
          ...(body.totalMarks !== undefined ? { total_marks: body.totalMarks } : {}),
          ...(body.passMarks !== undefined ? { pass_marks: body.passMarks } : {}),
          updated_by: principal.userId,
        });
      }
      const fresh = await repository.findById(organizationId, id);
      if (!fresh) throw AppError.notFound('exam');
      return toDto(fresh);
    });
    await this.deps.audit.record({
      action: 'exams.exam.updated',
      outcome: 'success',
      resource: { type: 'exam', id },
      metadata: { fields },
    });
    if (practiceSent) {
      await this.deps.audit.record({
        action: 'practice.limit.updated',
        outcome: 'success',
        resource: { type: 'exam', id },
        metadata: {
          categoryId: updated.categoryId,
          dailyLimit: updated.practiceDailyLimit,
          enabled: updated.practiceLimitEnabled,
        },
      });
    }
    return updated;
  }

  private mapUnique(error: unknown): unknown {
    if (uniqueViolationConstraint(error) === 'uq_exams_organization_code') {
      return new AppError('CONFLICT', {
        message: 'Another exam already uses this code.',
        details: [invalid('code', 'Another exam already uses this code.')],
      });
    }
    return error;
  }
}
