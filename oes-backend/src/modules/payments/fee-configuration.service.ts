import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { FeeConfigurationRepository, type FeeValues } from './fee-configuration.repository.js';
import { type DatePeriod, DEFAULT_CURRENCY, feeLockKey } from './fee-configuration.rules.js';
import type {
  FeeConfigurationBody,
  FeeConfigurationDto,
  FeeConfigurationOptionsDto,
  FeeStatusBody,
  ListFeeConfigurationsQuery,
} from './fee-configuration.schemas.js';
import { toApiAmount, toDecimalString, toMinor } from './money.js';

export interface FeeConfigurationDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
}

type Row = NonNullable<Awaited<ReturnType<FeeConfigurationRepository['findById']>>>;

function toDto(row: Row): FeeConfigurationDto {
  return {
    id: row.id,
    categoryId: row.category_id,
    categoryName: row.category_name,
    examCycleId: row.exam_cycle_id,
    examCycleName: null,
    registrationFee: toApiAmount(toMinor(row.registration_fee)),
    reattemptFee: toApiAmount(toMinor(row.reattempt_fee)),
    currency: row.currency,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function valuesOf(body: FeeConfigurationBody): FeeValues {
  return {
    category_id: body.categoryId,
    exam_cycle_id: body.examCycleId,
    registration_fee: toDecimalString(toMinor(body.registrationFee)),
    reattempt_fee: toDecimalString(toMinor(body.reattemptFee)),
    effective_from: body.effectiveFrom,
    effective_to: body.effectiveTo,
    status: body.status,
  };
}

const describePeriod = (period: DatePeriod) => `${period.from} – ${period.to ?? 'open-ended'}`;

/**
 * Registration and re-attempt fees per student category and exam cycle for Organization and
 * Portal Admins. Rows are never deleted (payments reference them); they are deactivated.
 * Overlapping ACTIVE periods for one category and cycle are refused here, under a transaction
 * advisory lock on (organization, category, cycle), on create, edit and activation.
 */
export class FeeConfigurationService {
  constructor(private readonly deps: FeeConfigurationDeps) {}

  async list(principal: Principal, query: ListFeeConfigurationsQuery) {
    const { organizationId } = requireTenant(principal);
    const { rows, total } = await new FeeConfigurationRepository(this.deps.db).list(
      organizationId,
      {
        categoryId: query.categoryId,
        examCycleId: query.examCycleId === '' ? undefined : query.examCycleId,
        status: query.status,
      },
      toLimitOffset(query),
    );
    return { items: rows.map(toDto), pagination: buildPageMeta(query, total) };
  }

  async options(principal: Principal): Promise<FeeConfigurationOptionsDto> {
    const { organizationId } = requireTenant(principal);
    const repository = new FeeConfigurationRepository(this.deps.db);
    const [categories, cycles] = await Promise.all([
      repository.listCategories(organizationId),
      repository.listExamCycles(organizationId),
    ]);
    return {
      categories: categories.map((row) => ({ id: row.id, name: row.name, active: row.is_active })),
      examCycles: cycles.map((id) => ({ id })),
    };
  }

  async create(principal: Principal, body: FeeConfigurationBody): Promise<FeeConfigurationDto> {
    const { organizationId } = requireTenant(principal);
    const created = await withTransaction(this.deps.db, async (trx) => {
      const repository = new FeeConfigurationRepository(trx);
      await this.assertCategory(repository, organizationId, body.categoryId);
      await repository.advisoryLock(feeLockKey(organizationId, body.categoryId, body.examCycleId));
      if (body.status === 'ACTIVE') {
        await this.assertNoOverlap(repository, organizationId, body);
      }
      const id = await repository.insert(organizationId, principal.userId, {
        ...valuesOf(body),
        currency: DEFAULT_CURRENCY,
      });
      return this.load(trx, organizationId, id);
    });
    await this.deps.audit.record({
      action: 'payments.fee-configuration.created',
      outcome: 'success',
      resource: { type: 'fee-configuration', id: created.id },
      metadata: {
        categoryId: created.categoryId,
        examCycleId: created.examCycleId,
        registrationFee: created.registrationFee,
        reattemptFee: created.reattemptFee,
        effectiveFrom: created.effectiveFrom,
        effectiveTo: created.effectiveTo,
        status: created.status,
      },
    });
    return created;
  }

  async update(
    principal: Principal,
    id: string,
    body: FeeConfigurationBody,
  ): Promise<FeeConfigurationDto> {
    const { organizationId } = requireTenant(principal);
    let before: FeeConfigurationDto | undefined;
    const updated = await withTransaction(this.deps.db, async (trx) => {
      const repository = new FeeConfigurationRepository(trx);
      const current = await repository.lockById(organizationId, id);
      if (!current) throw AppError.notFound('fee configuration');
      assertFresh(current.updated_at, body.expectedUpdatedAt);
      before = await this.load(trx, organizationId, id);
      if (body.categoryId !== current.category_id) {
        await this.assertCategory(repository, organizationId, body.categoryId);
      }
      await repository.advisoryLock(feeLockKey(organizationId, body.categoryId, body.examCycleId));
      if (body.status === 'ACTIVE') {
        await this.assertNoOverlap(repository, organizationId, body, id);
      }
      await repository.update(organizationId, id, {
        ...valuesOf(body),
        updated_by: principal.userId,
      });
      return this.load(trx, organizationId, id);
    });
    const changed = before ? changedFields(before, updated) : [];
    await this.deps.audit.record({
      action: 'payments.fee-configuration.updated',
      outcome: 'success',
      resource: { type: 'fee-configuration', id },
      metadata: {
        fields: changed,
        before: before ? auditSnapshot(before) : null,
        after: auditSnapshot(updated),
      },
    });
    return updated;
  }

  /** Activates or deactivates. Repeating the call changes nothing and records nothing. */
  async setStatus(
    principal: Principal,
    id: string,
    body: FeeStatusBody,
  ): Promise<FeeConfigurationDto> {
    const { organizationId } = requireTenant(principal);
    const outcome = { changed: false };
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new FeeConfigurationRepository(trx);
      const current = await repository.lockById(organizationId, id);
      if (!current) throw AppError.notFound('fee configuration');
      assertFresh(current.updated_at, body.expectedUpdatedAt);
      if (current.status !== body.status) {
        if (body.status === 'ACTIVE') {
          await repository.advisoryLock(
            feeLockKey(organizationId, current.category_id, current.exam_cycle_id),
          );
          await this.assertNoOverlap(
            repository,
            organizationId,
            {
              categoryId: current.category_id,
              examCycleId: current.exam_cycle_id,
              effectiveFrom: current.effective_from,
              effectiveTo: current.effective_to,
            },
            id,
          );
        }
        await repository.update(organizationId, id, {
          status: body.status,
          updated_by: principal.userId,
        });
        outcome.changed = true;
      }
      return this.load(trx, organizationId, id);
    });
    if (outcome.changed) {
      await this.deps.audit.record({
        action:
          body.status === 'ACTIVE'
            ? 'payments.fee-configuration.activated'
            : 'payments.fee-configuration.deactivated',
        outcome: 'success',
        resource: { type: 'fee-configuration', id },
        metadata: { categoryId: result.categoryId, examCycleId: result.examCycleId },
      });
    }
    return result;
  }

  private async load(db: DbExecutor, organizationId: string, id: string) {
    const row = await new FeeConfigurationRepository(db).findById(organizationId, id);
    if (!row) throw AppError.notFound('fee configuration');
    return toDto(row);
  }

  /** A body id that is not a category of the caller's organization is invalid input (400). */
  private async assertCategory(
    repository: FeeConfigurationRepository,
    organizationId: string,
    categoryId: string,
  ): Promise<void> {
    if (!(await repository.categoryExists(organizationId, categoryId))) {
      throw AppError.validation([
        { field: 'categoryId', issue: 'is not a student category of your organization' },
      ]);
    }
  }

  private async assertNoOverlap(
    repository: FeeConfigurationRepository,
    organizationId: string,
    fee: {
      categoryId: string;
      examCycleId: string;
      effectiveFrom: string;
      effectiveTo: string | null;
    },
    exceptId?: string,
  ): Promise<void> {
    const clashes = await repository.findOverlapping(
      organizationId,
      fee.categoryId,
      fee.examCycleId,
      { from: fee.effectiveFrom, to: fee.effectiveTo },
      exceptId,
    );
    const [first] = clashes;
    if (!first) return;
    const issue = `Overlaps the active fee for ${describePeriod({
      from: first.effective_from,
      to: first.effective_to,
    })}. Change the dates or deactivate that fee.`;
    throw new AppError('FEE_PERIOD_OVERLAP', {
      details: [
        { field: 'effectiveFrom', issue },
        { field: 'effectiveTo', issue },
      ],
    });
  }
}

function assertFresh(actual: Date, expected: string | undefined): void {
  if (expected === undefined) return;
  if (new Date(expected).getTime() !== actual.getTime()) {
    throw AppError.conflict(
      'This fee was changed by someone else. Reload it to see the latest values.',
    );
  }
}

const AUDITED_FIELDS = [
  'categoryId',
  'examCycleId',
  'registrationFee',
  'reattemptFee',
  'effectiveFrom',
  'effectiveTo',
  'status',
] as const;

function auditSnapshot(dto: FeeConfigurationDto): Record<string, unknown> {
  return Object.fromEntries(AUDITED_FIELDS.map((field) => [field, dto[field]]));
}

function changedFields(before: FeeConfigurationDto, after: FeeConfigurationDto): string[] {
  return AUDITED_FIELDS.filter((field) => before[field] !== after[field]);
}
