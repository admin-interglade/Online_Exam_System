import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { DiscountTypeValue } from './coupons.rules.js';
import type { ConfigStatusValue } from './fee-configuration.rules.js';

export interface CouponFilters {
  readonly q?: string | undefined;
  readonly status?: ConfigStatusValue | undefined;
  readonly discountType?: DiscountTypeValue | undefined;
}

export interface CouponValues {
  readonly code: string;
  readonly discount_type: DiscountTypeValue;
  readonly discount_value: string;
  readonly valid_from: string;
  readonly valid_to: string;
  readonly usage_limit: number | null;
  readonly status: ConfigStatusValue;
}

/** Escapes `%`, `_` and the escape character so user text is matched literally by ILIKE. */
const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** `timestamptz` → `2026-11-30T18:30:00.000Z`. */
const ISO_FORMAT = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

/** Data access for coupons. Every query is scoped to one organization. */
export class CouponsRepository {
  constructor(private readonly db: DbExecutor) {}

  private base(organizationId: string) {
    return this.db.selectFrom('coupons').where('coupons.organization_id', '=', organizationId);
  }

  /** `timeZone` turns the stored days into the first and last instant of those local days. */
  private withColumns(query: ReturnType<CouponsRepository['base']>, timeZone: string) {
    return query.select([
      'coupons.id',
      'coupons.code',
      'coupons.discount_type',
      'coupons.discount_value',
      'coupons.currency',
      sql<string>`to_char(coupons.valid_from, 'YYYY-MM-DD')`.as('valid_from_date'),
      sql<string>`to_char(coupons.valid_to, 'YYYY-MM-DD')`.as('valid_to_date'),
      sql<string>`to_char((coupons.valid_from::timestamp at time zone ${timeZone}) at time zone 'UTC', ${sql.raw(ISO_FORMAT)})`.as(
        'valid_from_instant',
      ),
      sql<string>`to_char((((coupons.valid_to + 1)::timestamp at time zone ${timeZone}) - interval '1 millisecond') at time zone 'UTC', ${sql.raw(ISO_FORMAT)})`.as(
        'valid_to_instant',
      ),
      'coupons.usage_limit',
      'coupons.used_count',
      sql<
        string[]
      >`coalesce((select array_agg(cs.school_id::text order by cs.school_id) from coupon_schools cs where cs.coupon_id = coupons.id), '{}'::text[])`.as(
        'school_ids',
      ),
      'coupons.status',
      'coupons.created_at',
      'coupons.updated_at',
    ]);
  }

  private filtered(organizationId: string, filter: CouponFilters) {
    let query = this.base(organizationId);
    if (filter.q) {
      query = query.where(sql<boolean>`coupons.code ilike ${likePattern(filter.q)} escape '\\'`);
    }
    if (filter.status) query = query.where('coupons.status', '=', filter.status);
    if (filter.discountType) query = query.where('coupons.discount_type', '=', filter.discountType);
    return query;
  }

  async list(
    organizationId: string,
    filter: CouponFilters,
    page: { limit: number; offset: number },
    timeZone: string,
  ) {
    const [rows, count] = await Promise.all([
      this.withColumns(this.filtered(organizationId, filter), timeZone)
        .orderBy('coupons.created_at', 'desc')
        .orderBy('coupons.id')
        .limit(page.limit)
        .offset(page.offset)
        .execute(),
      this.filtered(organizationId, filter)
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow(),
    ]);
    return { rows, total: Number(count.total) };
  }

  findById(organizationId: string, id: string, timeZone: string) {
    return this.withColumns(this.base(organizationId), timeZone)
      .where('coupons.id', '=', id)
      .executeTakeFirst();
  }

  /** Locks the row for the rest of the transaction. */
  lockById(organizationId: string, id: string) {
    return this.db
      .selectFrom('coupons')
      .select(['id', 'code', 'status', 'used_count', 'updated_at'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
  }

  async codeExists(organizationId: string, code: string, exceptId?: string): Promise<boolean> {
    let query = this.db
      .selectFrom('coupons')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('code', '=', code);
    if (exceptId) query = query.where('id', '!=', exceptId);
    return (await query.limit(1).executeTakeFirst()) !== undefined;
  }

  /** The ids among `schoolIds` that are schools of the organization. */
  async existingSchoolIds(organizationId: string, schoolIds: readonly string[]) {
    if (schoolIds.length === 0) return new Set<string>();
    const rows = await this.db
      .selectFrom('schools')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('id', 'in', [...schoolIds])
      .execute();
    return new Set(rows.map((row) => row.id));
  }

  async insert(organizationId: string, userId: string, values: CouponValues): Promise<string> {
    const row = await this.db
      .insertInto('coupons')
      .values({
        ...values,
        organization_id: organizationId,
        created_by: userId,
        updated_by: userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async update(
    organizationId: string,
    id: string,
    values: Partial<CouponValues> & { updated_by: string },
  ): Promise<void> {
    await this.db
      .updateTable('coupons')
      .set(values)
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .execute();
  }

  /** Replaces the coupon's school restriction (empty = every school). */
  async replaceSchools(couponId: string, schoolIds: readonly string[]): Promise<void> {
    await this.db.deleteFrom('coupon_schools').where('coupon_id', '=', couponId).execute();
    if (schoolIds.length === 0) return;
    await this.db
      .insertInto('coupon_schools')
      .values(schoolIds.map((schoolId) => ({ coupon_id: couponId, school_id: schoolId })))
      .execute();
  }
}
