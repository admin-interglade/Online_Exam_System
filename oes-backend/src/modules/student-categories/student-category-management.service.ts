import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { CategoryManagementRepository } from './student-category-management.repository.js';
import type {
  CategoryDetailDto,
  CategoryDto,
  CategoryStatusBody,
  CreateCategoryBody,
  ListCategoriesQuery,
  UpdateCategoryBody,
} from './student-category-management.schemas.js';
import {
  type CategoryRanges,
  codeFromName,
  expandGrades,
  gradesToRange,
} from './student-category-rules.js';

export interface CategoryManagementDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
}

/** Exams listed on a category's detail. The count covers all of them. */
const MAX_LISTED_EXAMS = 50;
/** Attempts at a free generated code (`CODE`, `CODE-2`, ...). */
const CODE_ATTEMPTS = 20;

type Row = NonNullable<Awaited<ReturnType<CategoryManagementRepository['findById']>>>;

function toDto(row: Row): CategoryDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    minAge: row.min_age,
    maxAge: row.max_age,
    minGrade: row.min_grade,
    maxGrade: row.max_grade,
    grades: expandGrades(row.min_grade, row.max_grade),
    ageCutoffDate: row.age_cutoff_date,
    priority: row.priority,
    status: row.is_active ? 'ACTIVE' : 'INACTIVE',
    active: row.is_active,
    availableForNewExams: row.is_active,
    examCount: Number(row.exam_count ?? 0),
    studentCount: Number(row.student_count ?? 0),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function rangesOf(row: {
  min_age: number;
  max_age: number;
  min_grade: number;
  max_grade: number;
}): CategoryRanges {
  return {
    minAge: row.min_age,
    maxAge: row.max_age,
    minGrade: row.min_grade,
    maxGrade: row.max_grade,
  };
}

const span = (low: number, high: number) => (low === high ? String(low) : `${low}–${high}`);

function gradesOrThrow(grades: readonly number[]) {
  const result = gradesToRange(grades);
  if (!result.ok) throw AppError.validation([{ field: 'grades', issue: result.issue }]);
  return result;
}

/**
 * Student category configuration for Portal Admins: age and grade ranges, age cut-off date and
 * active status. Categories are never deleted (students and exams reference them); they are
 * deactivated instead. Overlap between ACTIVE categories is rejected here, in the database
 * transaction, whatever the browser checked.
 */
export class StudentCategoryManagementService {
  constructor(private readonly deps: CategoryManagementDeps) {}

  private organizationOf(principal: Principal): string {
    return requireTenant(principal).organizationId;
  }

  async list(principal: Principal, query: ListCategoriesQuery) {
    const organizationId = this.organizationOf(principal);
    const { rows, total } = await new CategoryManagementRepository(this.deps.db).list(
      organizationId,
      {
        q: query.q === '' ? undefined : query.q,
        status: query.status,
        age: query.age,
        grade: query.grade,
      },
      toLimitOffset(query),
    );
    return { items: rows.map(toDto), pagination: buildPageMeta(query, total) };
  }

  async get(principal: Principal, id: string): Promise<CategoryDetailDto> {
    return this.load(this.deps.db, this.organizationOf(principal), id);
  }

  private async load(db: DbExecutor, organizationId: string, id: string) {
    const repository = new CategoryManagementRepository(db);
    const row = await repository.findById(organizationId, id);
    if (!row) throw AppError.notFound('category');
    const exams = await repository.listExams(organizationId, id, MAX_LISTED_EXAMS);
    return {
      ...toDto(row),
      exams: exams.map(({ id: examId, title, status }) => ({ id: examId, title, status })),
    };
  }

  /** Rejects an ACTIVE configuration that overlaps another active category. */
  private async assertNoOverlap(
    repository: CategoryManagementRepository,
    organizationId: string,
    ranges: CategoryRanges,
    exceptId?: string,
  ): Promise<void> {
    const clashes = await repository.findOverlapping(organizationId, ranges, exceptId);
    const [first] = clashes;
    if (!first) return;
    const others = clashes.length > 1 ? ` and ${String(clashes.length - 1)} more` : '';
    throw new AppError('CONFLICT', {
      message: 'This configuration overlaps an existing active category.',
      details: [
        {
          field: 'minAge',
          issue: `Overlaps “${first.name}”${others} (ages ${span(first.min_age, first.max_age)}, grades ${span(first.min_grade, first.max_grade)}). Change the ages or grades, or deactivate the other category.`,
        },
      ],
    });
  }

  private async assertNameFree(
    repository: CategoryManagementRepository,
    organizationId: string,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    if (await repository.nameExists(organizationId, name, exceptId)) {
      throw new AppError('CONFLICT', {
        message: 'Another category already uses this name.',
        details: [{ field: 'name', issue: 'Another category already uses this name.' }],
      });
    }
  }

  private async freeCode(
    repository: CategoryManagementRepository,
    organizationId: string,
    name: string,
  ): Promise<string> {
    const base = codeFromName(name);
    for (let attempt = 1; attempt <= CODE_ATTEMPTS; attempt += 1) {
      const code = attempt === 1 ? base : `${base.slice(0, 46)}-${String(attempt)}`;
      if (!(await repository.codeExists(organizationId, code))) return code;
    }
    throw AppError.conflict('A free category code could not be generated. Enter a code.');
  }

  async create(principal: Principal, body: CreateCategoryBody): Promise<CategoryDetailDto> {
    const organizationId = this.organizationOf(principal);
    const grades = gradesOrThrow(body.grades);
    const ranges: CategoryRanges = {
      minAge: body.minAge,
      maxAge: body.maxAge,
      minGrade: grades.minGrade,
      maxGrade: grades.maxGrade,
    };

    let created: CategoryDetailDto;
    try {
      created = await withTransaction(this.deps.db, async (trx) => {
        const repository = new CategoryManagementRepository(trx);
        await repository.lockOrganization(organizationId);
        await this.assertNameFree(repository, organizationId, body.name);
        if (body.code && (await repository.codeExists(organizationId, body.code))) {
          throw new AppError('CONFLICT', {
            message: 'Another category already uses this code.',
            details: [{ field: 'code', issue: 'Another category already uses this code.' }],
          });
        }
        if (body.active) await this.assertNoOverlap(repository, organizationId, ranges);
        const id = await repository.insert({
          organization_id: organizationId,
          code: body.code ?? (await this.freeCode(repository, organizationId, body.name)),
          name: body.name,
          min_age: ranges.minAge,
          max_age: ranges.maxAge,
          min_grade: ranges.minGrade,
          max_grade: ranges.maxGrade,
          age_cutoff_date: body.ageCutoffDate ?? null,
          priority: body.priority,
          is_active: body.active,
          created_by: principal.userId,
          updated_by: principal.userId,
        });
        return this.load(trx, organizationId, id);
      });
    } catch (error) {
      throw this.mapUnique(error);
    }
    await this.deps.audit.record({
      action: 'student-categories.category.created',
      outcome: 'success',
      resource: { type: 'student-category', id: created.id },
      metadata: { code: created.code, status: created.status },
    });
    return created;
  }

  async update(
    principal: Principal,
    id: string,
    body: UpdateCategoryBody,
  ): Promise<CategoryDetailDto> {
    const organizationId = this.organizationOf(principal);
    let changed: string[] = [];
    let updated: CategoryDetailDto;
    try {
      updated = await withTransaction(this.deps.db, async (trx) => {
        const repository = new CategoryManagementRepository(trx);
        await repository.lockOrganization(organizationId);
        const current = await repository.lockById(organizationId, id);
        if (!current) throw AppError.notFound('category');
        this.assertFresh(current.updated_at, body.expectedUpdatedAt);
        const row = await repository.findById(organizationId, id);
        if (!row) throw AppError.notFound('category');

        const grades = body.grades ? gradesOrThrow(body.grades) : null;
        const next: CategoryRanges = {
          minAge: body.minAge ?? row.min_age,
          maxAge: body.maxAge ?? row.max_age,
          minGrade: grades?.minGrade ?? row.min_grade,
          maxGrade: grades?.maxGrade ?? row.max_grade,
        };
        if (next.minAge > next.maxAge) {
          throw AppError.validation([
            { field: 'minAge', issue: 'The minimum age cannot be higher than the maximum age.' },
          ]);
        }
        if (body.name !== undefined && body.name.toLowerCase() !== row.name.toLowerCase()) {
          await this.assertNameFree(repository, organizationId, body.name, id);
        }
        if (row.is_active) await this.assertNoOverlap(repository, organizationId, next, id);

        changed = Object.keys(body).filter((key) => key !== 'expectedUpdatedAt');
        await repository.update(organizationId, id, {
          ...(body.name !== undefined ? { name: body.name } : {}),
          min_age: next.minAge,
          max_age: next.maxAge,
          min_grade: next.minGrade,
          max_grade: next.maxGrade,
          ...(body.ageCutoffDate !== undefined ? { age_cutoff_date: body.ageCutoffDate } : {}),
          ...(body.priority !== undefined ? { priority: body.priority } : {}),
          updated_by: principal.userId,
        });
        return this.load(trx, organizationId, id);
      });
    } catch (error) {
      throw this.mapUnique(error);
    }
    await this.deps.audit.record({
      action: 'student-categories.category.updated',
      outcome: 'success',
      resource: { type: 'student-category', id },
      metadata: { fields: changed },
    });
    return updated;
  }

  /**
   * Deactivates (or re-activates) a category. Repeating the call changes nothing. There is no
   * delete: linked students and exams keep their category, and an inactive category only stops
   * being offered for NEW exams. Re-activating is checked for overlap like a new category.
   */
  async setActive(
    principal: Principal,
    id: string,
    active: boolean,
    body: CategoryStatusBody,
  ): Promise<CategoryDetailDto> {
    const organizationId = this.organizationOf(principal);
    const outcome = { changed: false };
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new CategoryManagementRepository(trx);
      await repository.lockOrganization(organizationId);
      const current = await repository.lockById(organizationId, id);
      if (!current) throw AppError.notFound('category');
      this.assertFresh(current.updated_at, body.expectedUpdatedAt);
      if (current.is_active !== active) {
        if (active) {
          const row = await repository.findById(organizationId, id);
          if (!row) throw AppError.notFound('category');
          await this.assertNoOverlap(repository, organizationId, rangesOf(row), id);
        }
        await repository.update(organizationId, id, {
          is_active: active,
          updated_by: principal.userId,
        });
        outcome.changed = true;
      }
      return this.load(trx, organizationId, id);
    });
    if (outcome.changed) {
      await this.deps.audit.record({
        action: active
          ? 'student-categories.category.activated'
          : 'student-categories.category.deactivated',
        outcome: 'success',
        resource: { type: 'student-category', id },
        metadata: { examCount: result.examCount, studentCount: result.studentCount },
      });
    }
    return result;
  }

  private assertFresh(actual: Date, expected: string | undefined): void {
    if (expected === undefined) return;
    if (new Date(expected).getTime() !== actual.getTime()) {
      throw AppError.conflict(
        'This category was changed by someone else. Reload it to see the latest values.',
      );
    }
  }

  private mapUnique(error: unknown): unknown {
    const constraint = uniqueViolationConstraint(error);
    if (constraint === 'uq_student_categories_organization_code') {
      return new AppError('CONFLICT', {
        message: 'Another category already uses this code.',
        details: [{ field: 'code', issue: 'Another category already uses this code.' }],
      });
    }
    return error;
  }
}
