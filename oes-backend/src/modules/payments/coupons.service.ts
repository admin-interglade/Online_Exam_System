import type { Kysely } from 'kysely';

import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { CouponsRepository, type CouponValues } from './coupons.repository.js';
import { toCouponDay, usageLimitIssue } from './coupons.rules.js';
import type {
  CouponBody,
  CouponDto,
  CouponStatusBody,
  ListCouponsQuery,
} from './coupons.schemas.js';
import { toApiAmount, toDecimalString, toMinor } from './money.js';

export interface CouponsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  /** The organization's local time zone: coupon days start and end in it. */
  readonly timeZone: string;
}

type Row = NonNullable<Awaited<ReturnType<CouponsRepository['findById']>>>;

function toDto(row: Row): CouponDto {
  return {
    id: row.id,
    code: row.code,
    discountType: row.discount_type,
    discountValue: toApiAmount(toMinor(row.discount_value)),
    currency: row.currency,
    validFrom: row.valid_from_instant,
    validTo: row.valid_to_instant,
    validFromDate: row.valid_from_date,
    validToDate: row.valid_to_date,
    usageLimit: row.usage_limit,
    usedCount: row.used_count,
    schoolIds: row.school_ids,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const codeExistsError = () =>
  new AppError('COUPON_CODE_EXISTS', {
    details: [{ field: 'code', issue: 'Another coupon already uses this code.' }],
  });

const AUDITED_FIELDS = [
  'code',
  'discountType',
  'discountValue',
  'validFromDate',
  'validToDate',
  'usageLimit',
  'status',
] as const;

function auditSnapshot(dto: CouponDto): Record<string, unknown> {
  return {
    ...Object.fromEntries(AUDITED_FIELDS.map((field) => [field, dto[field]])),
    schoolIds: dto.schoolIds,
  };
}

function changedFields(before: CouponDto, after: CouponDto): string[] {
  const fields: string[] = AUDITED_FIELDS.filter((field) => before[field] !== after[field]);
  if ([...before.schoolIds].sort().join() !== [...after.schoolIds].sort().join()) {
    fields.push('schoolIds');
  }
  return fields;
}

/**
 * Discount coupons for Organization and Portal Admins. Codes are unique per organization
 * (stored upper case). Coupons are never deleted (redemptions reference them); they are
 * deactivated. Editing the code or discount of a coupon that has been used is allowed and audited
 * with the redemption count.
 */
export class CouponsService {
  constructor(private readonly deps: CouponsDeps) {}

  async list(principal: Principal, query: ListCouponsQuery) {
    const { organizationId } = requireTenant(principal);
    const { rows, total } = await new CouponsRepository(this.deps.db).list(
      organizationId,
      {
        q: query.q === '' ? undefined : query.q,
        status: query.status,
        discountType: query.discountType,
      },
      toLimitOffset(query),
      this.deps.timeZone,
    );
    return { items: rows.map(toDto), pagination: buildPageMeta(query, total) };
  }

  async create(principal: Principal, body: CouponBody): Promise<CouponDto> {
    const { organizationId } = requireTenant(principal);
    const values = this.valuesOf(body);
    const schoolIds = [...new Set(body.schoolIds)];
    let created: CouponDto;
    try {
      created = await withTransaction(this.deps.db, async (trx) => {
        const repository = new CouponsRepository(trx);
        await this.assertSchools(repository, organizationId, schoolIds);
        if (await repository.codeExists(organizationId, values.code)) throw codeExistsError();
        const id = await repository.insert(organizationId, principal.userId, values);
        await repository.replaceSchools(id, schoolIds);
        return this.load(trx, organizationId, id);
      });
    } catch (error) {
      throw mapUnique(error);
    }
    await this.deps.audit.record({
      action: 'payments.coupon.created',
      outcome: 'success',
      resource: { type: 'coupon', id: created.id },
      metadata: auditSnapshot(created),
    });
    return created;
  }

  async update(principal: Principal, id: string, body: CouponBody): Promise<CouponDto> {
    const { organizationId } = requireTenant(principal);
    const values = this.valuesOf(body);
    const schoolIds = [...new Set(body.schoolIds)];
    let before: CouponDto | undefined;
    let updated: CouponDto;
    try {
      updated = await withTransaction(this.deps.db, async (trx) => {
        const repository = new CouponsRepository(trx);
        const current = await repository.lockById(organizationId, id);
        if (!current) throw AppError.notFound('coupon');
        assertFresh(current.updated_at, body.expectedUpdatedAt);
        const limitIssue = usageLimitIssue(values.usage_limit, current.used_count);
        if (limitIssue) {
          throw new AppError('COUPON_USAGE_LIMIT_BELOW_USED', {
            details: [{ field: 'usageLimit', issue: limitIssue }],
          });
        }
        await this.assertSchools(repository, organizationId, schoolIds);
        if (
          values.code !== current.code &&
          (await repository.codeExists(organizationId, values.code, id))
        ) {
          throw codeExistsError();
        }
        before = await this.load(trx, organizationId, id);
        await repository.update(organizationId, id, { ...values, updated_by: principal.userId });
        await repository.replaceSchools(id, schoolIds);
        return this.load(trx, organizationId, id);
      });
    } catch (error) {
      throw mapUnique(error);
    }
    await this.deps.audit.record({
      action: 'payments.coupon.updated',
      outcome: 'success',
      resource: { type: 'coupon', id },
      metadata: {
        fields: before ? changedFields(before, updated) : [],
        usedCount: updated.usedCount,
        before: before ? auditSnapshot(before) : null,
        after: auditSnapshot(updated),
      },
    });
    return updated;
  }

  /** Activates or deactivates. Repeating the call changes nothing and records nothing. */
  async setStatus(principal: Principal, id: string, body: CouponStatusBody): Promise<CouponDto> {
    const { organizationId } = requireTenant(principal);
    const outcome = { changed: false };
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new CouponsRepository(trx);
      const current = await repository.lockById(organizationId, id);
      if (!current) throw AppError.notFound('coupon');
      assertFresh(current.updated_at, body.expectedUpdatedAt);
      if (current.status !== body.status) {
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
          body.status === 'ACTIVE' ? 'payments.coupon.activated' : 'payments.coupon.deactivated',
        outcome: 'success',
        resource: { type: 'coupon', id },
        metadata: { code: result.code, usedCount: result.usedCount },
      });
    }
    return result;
  }

  private valuesOf(body: CouponBody): CouponValues {
    const details: ErrorDetail[] = [];
    const validFrom = toCouponDay(body.validFrom, this.deps.timeZone);
    const validTo = toCouponDay(body.validTo, this.deps.timeZone);
    if (!validFrom) details.push({ field: 'validFrom', issue: 'is not a valid date' });
    if (!validTo) details.push({ field: 'validTo', issue: 'is not a valid date' });
    if (validFrom && validTo && validTo < validFrom) {
      details.push({ field: 'validTo', issue: 'The end date cannot be before the start date.' });
    }
    if (details.length > 0 || !validFrom || !validTo) throw AppError.validation(details);
    return {
      code: body.code,
      discount_type: body.discountType,
      discount_value: toDecimalString(toMinor(body.discountValue)),
      valid_from: validFrom,
      valid_to: validTo,
      usage_limit: body.usageLimit,
      status: body.status,
    };
  }

  /** Every restricted school must belong to the caller's organization (400, field schoolIds). */
  private async assertSchools(
    repository: CouponsRepository,
    organizationId: string,
    schoolIds: readonly string[],
  ): Promise<void> {
    const known = await repository.existingSchoolIds(organizationId, schoolIds);
    const unknown = schoolIds.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      throw AppError.validation([
        {
          field: 'schoolIds',
          issue: `${String(unknown.length)} of the selected schools are not schools of your organization`,
        },
      ]);
    }
  }

  private async load(db: DbExecutor, organizationId: string, id: string) {
    const row = await new CouponsRepository(db).findById(organizationId, id, this.deps.timeZone);
    if (!row) throw AppError.notFound('coupon');
    return toDto(row);
  }
}

function assertFresh(actual: Date, expected: string | undefined): void {
  if (expected === undefined) return;
  if (new Date(expected).getTime() !== actual.getTime()) {
    throw AppError.conflict(
      'This coupon was changed by someone else. Reload it to see the latest values.',
    );
  }
}

function mapUnique(error: unknown): unknown {
  return uniqueViolationConstraint(error) === 'uq_coupons_organization_code'
    ? codeExistsError()
    : error;
}
