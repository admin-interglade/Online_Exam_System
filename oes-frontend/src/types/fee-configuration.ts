/**
 * Registration fee and discount configuration (ticket "Registration fee and discount
 * configuration"), Organization Admin and Portal Admin. Contract in
 * docs/api-contracts/fee-configuration.md. The backend validates every amount, date and rule
 * and audit-logs every change; the browser only checks input for quick feedback.
 */

export type ConfigStatus = 'ACTIVE' | 'INACTIVE';

export type DiscountType = 'PERCENTAGE' | 'FLAT';

export interface FeeConfiguration {
  id: string;
  categoryId: string;
  /** Display name when the backend includes it. */
  categoryName: string | null;
  examCycleId: string;
  examCycleName: string | null;
  registrationFee: number;
  reattemptFee: number;
  currency: string;
  /** ISO date "YYYY-MM-DD". */
  effectiveFrom: string;
  /** ISO date; null = open-ended. */
  effectiveTo: string | null;
  status: ConfigStatus;
}

/** POST / PUT body. Currency is set by the backend. */
export interface FeeConfigurationInput {
  categoryId: string;
  examCycleId: string;
  registrationFee: number;
  reattemptFee: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: ConfigStatus;
}

export interface Coupon {
  id: string;
  code: string;
  discountType: DiscountType;
  discountValue: number;
  /** Currency of a FLAT discount, when the backend includes it. */
  currency: string | null;
  /** ISO 8601 instants. */
  validFrom: string;
  validTo: string;
  /** Null = unlimited. */
  usageLimit: number | null;
  /** Redemptions so far, when the backend includes it. */
  usedCount: number | null;
  /** Empty = every school. */
  schoolIds: string[];
  status: ConfigStatus;
}

export interface CouponInput {
  code: string;
  discountType: DiscountType;
  discountValue: number;
  validFrom: string;
  validTo: string;
  usageLimit: number | null;
  schoolIds: string[];
  status: ConfigStatus;
}

export interface FeeConfigurationQuery {
  page: number;
  pageSize: number;
  categoryId: string | null;
  examCycleId: string;
  status: ConfigStatus | null;
}

export interface CouponQuery {
  page: number;
  pageSize: number;
  /** Code search. */
  q: string;
  status: ConfigStatus | null;
  discountType: DiscountType | null;
}

export interface ConfigPage<T> {
  items: T[];
  /** Null when the backend returned the whole list without pagination. */
  totalItems: number | null;
}
