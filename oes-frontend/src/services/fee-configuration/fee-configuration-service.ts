import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { FEE_CONFIGURATION_ENDPOINTS } from '@/services/endpoints';
import {
  type ConfigPage,
  type ConfigStatus,
  type Coupon,
  type CouponInput,
  type CouponQuery,
  type DiscountType,
  type FeeConfiguration,
  type FeeConfigurationInput,
  type FeeConfigurationQuery,
} from '@/types/fee-configuration';

type UnknownRecord = Record<string, unknown>;

export const FEE_CONFIGURATION_QUERY_KEY = ['admin', 'fee-configuration'] as const;

export function feeListQueryKey(query: FeeConfigurationQuery) {
  return [...FEE_CONFIGURATION_QUERY_KEY, 'fees', query] as const;
}

export function couponListQueryKey(query: CouponQuery) {
  return [...FEE_CONFIGURATION_QUERY_KEY, 'coupons', query] as const;
}

class ShapeError extends Error {}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function requiredText(value: unknown): string {
  const result = optionalText(value);
  if (result === null) throw new ShapeError();
  return result;
}

function nonNegative(value: unknown): number | null {
  const parsed =
    typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function requiredAmount(value: unknown): number {
  const result = nonNegative(value);
  if (result === null) throw new ShapeError();
  return result;
}

function optionalCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function isoDate(value: unknown): string | null {
  const text = optionalText(value);
  if (!text) return null;
  // Accept "YYYY-MM-DD" or a full instant; keep only the calendar date.
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  return match?.[1] ?? null;
}

function instant(value: unknown): string {
  const text = requiredText(value);
  if (Number.isNaN(Date.parse(text))) throw new ShapeError();
  return text;
}

function status(value: unknown): ConfigStatus {
  if (value === 'ACTIVE' || value === 'INACTIVE') return value;
  throw new ShapeError();
}

function discountType(value: unknown): DiscountType {
  if (value === 'PERCENTAGE' || value === 'FLAT') return value;
  // The ticket says "percentage/fixed"; FIXED is read as FLAT.
  if (value === 'FIXED') return 'FLAT';
  throw new ShapeError();
}

export function readFee(value: unknown): FeeConfiguration {
  if (!isRecord(value)) throw new ShapeError();
  const effectiveFrom = isoDate(value.effectiveFrom);
  const currency = requiredText(value.currency).toUpperCase();
  if (!effectiveFrom || !/^[A-Z]{3}$/.test(currency)) throw new ShapeError();
  return {
    id: requiredText(value.id),
    categoryId: requiredText(value.categoryId),
    categoryName: optionalText(value.categoryName),
    examCycleId: requiredText(value.examCycleId),
    examCycleName: optionalText(value.examCycleName),
    registrationFee: requiredAmount(value.registrationFee),
    reattemptFee: requiredAmount(value.reattemptFee),
    currency,
    effectiveFrom,
    effectiveTo: isoDate(value.effectiveTo),
    status: status(value.status),
  };
}

export function readCoupon(value: unknown): Coupon {
  if (!isRecord(value)) throw new ShapeError();
  const currency = optionalText(value.currency)?.toUpperCase() ?? null;
  return {
    id: requiredText(value.id),
    code: requiredText(value.code),
    discountType: discountType(value.discountType),
    discountValue: requiredAmount(value.discountValue),
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    validFrom: instant(value.validFrom),
    validTo: instant(value.validTo),
    usageLimit: optionalCount(value.usageLimit),
    usedCount: optionalCount(value.usedCount ?? value.usageCount),
    schoolIds: Array.isArray(value.schoolIds)
      ? value.schoolIds.flatMap((id) => (optionalText(id) ? [String(id).trim()] : []))
      : [],
    status: status(value.status),
  };
}

/**
 * Lists: the ticket's `{ data: [...] }` (with `meta.pagination` per api-conventions.md) or the
 * paged-object form `{ data: { items, page } }`. Order is kept as sent.
 */
function readList<T>(
  payload: unknown,
  what: string,
  readItem: (item: unknown) => T,
): ConfigPage<T> {
  try {
    if (!isRecord(payload)) throw new ShapeError();
    const { data } = payload;
    if (Array.isArray(data)) {
      const pagination =
        isRecord(payload.meta) && isRecord(payload.meta.pagination) ? payload.meta.pagination : {};
      return { items: data.map(readItem), totalItems: optionalCount(pagination.totalItems) };
    }
    if (isRecord(data) && Array.isArray(data.items)) {
      const page = isRecord(data.page) ? data.page : {};
      return { items: data.items.map(readItem), totalItems: optionalCount(page.totalItems) };
    }
    throw new ShapeError();
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
    }
    throw error;
  }
}

export function parseFeeList(payload: unknown): ConfigPage<FeeConfiguration> {
  return readList(payload, 'fee configuration list', readFee);
}

export function parseCouponList(payload: unknown): ConfigPage<Coupon> {
  return readList(payload, 'coupon list', readCoupon);
}

/** Drops empty filters so only meaningful query parameters are sent. */
function params(query: object): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(query).filter(
      ([, value]) => value !== null && value !== undefined && value !== '',
    ),
  );
}

/**
 * Fee configuration and coupons. Writes return nothing the UI relies on: after a change the
 * lists are re-read from the backend, which is the only source of truth.
 */
export const feeConfigurationService = {
  async listFees(
    query: FeeConfigurationQuery,
    signal?: AbortSignal,
  ): Promise<ConfigPage<FeeConfiguration>> {
    const payload = await http.get<unknown>(FEE_CONFIGURATION_ENDPOINTS.fees, {
      params: params(query),
      signal,
    });
    return parseFeeList(payload);
  },

  async saveFee(id: string | null, input: FeeConfigurationInput): Promise<void> {
    if (id) await http.put<unknown>(FEE_CONFIGURATION_ENDPOINTS.fee(id), input);
    else await http.post<unknown>(FEE_CONFIGURATION_ENDPOINTS.fees, input);
  },

  async setFeeStatus(id: string, next: ConfigStatus): Promise<void> {
    await http.patch<unknown>(FEE_CONFIGURATION_ENDPOINTS.feeStatus(id), { status: next });
  },

  async listCoupons(query: CouponQuery, signal?: AbortSignal): Promise<ConfigPage<Coupon>> {
    const payload = await http.get<unknown>(FEE_CONFIGURATION_ENDPOINTS.coupons, {
      params: params(query),
      signal,
    });
    return parseCouponList(payload);
  },

  async saveCoupon(id: string | null, input: CouponInput): Promise<void> {
    if (id) await http.put<unknown>(FEE_CONFIGURATION_ENDPOINTS.coupon(id), input);
    else await http.post<unknown>(FEE_CONFIGURATION_ENDPOINTS.coupons, input);
  },

  async setCouponStatus(id: string, next: ConfigStatus): Promise<void> {
    await http.patch<unknown>(FEE_CONFIGURATION_ENDPOINTS.couponStatus(id), { status: next });
  },
};
