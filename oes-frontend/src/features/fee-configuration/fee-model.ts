import { type ApiError } from '@/services/api/api-error';
import {
  type ConfigStatus,
  type Coupon,
  type CouponInput,
  type DiscountType,
  type FeeConfiguration,
  type FeeConfigurationInput,
} from '@/types/fee-configuration';
import { type Tone } from '@/types/ui';

/*
 * Form state, quick client checks and display wording. The backend re-validates everything
 * (amounts, dates, overlaps, uniqueness, eligibility) and is the only authority.
 */

export const STATUS_TEXT: Readonly<Record<ConfigStatus, { label: string; tone: Tone }>> = {
  ACTIVE: { label: 'Active', tone: 'success' },
  INACTIVE: { label: 'Inactive', tone: 'neutral' },
};

export const STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
];

export const DISCOUNT_TYPE_OPTIONS = [
  { value: 'PERCENTAGE', label: 'Percentage' },
  { value: 'FLAT', label: 'Flat amount' },
];

export const MAX_AMOUNT = 10_000_000;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const COUPON_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/;

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

/* ---------- Formatting ---------- */

export function formatMoney(amount: number, currency: string, locale?: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** "2026-11-01" shown as that calendar day everywhere. */
export function formatDate(isoDate: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${isoDate}T00:00:00Z`),
  );
}

export function formatInstant(iso: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

export function formatEffective(from: string, to: string | null): string {
  return to ? `${formatDate(from)} – ${formatDate(to)}` : `From ${formatDate(from)} (no end date)`;
}

export function formatDiscount(
  coupon: Pick<Coupon, 'discountType' | 'discountValue' | 'currency'>,
) {
  if (coupon.discountType === 'PERCENTAGE') return `${String(coupon.discountValue)}% off`;
  return coupon.currency
    ? `${formatMoney(coupon.discountValue, coupon.currency)} off`
    : `${String(coupon.discountValue)} off (flat)`;
}

export function formatUsage(coupon: Pick<Coupon, 'usageLimit' | 'usedCount'>): string {
  if (coupon.usageLimit === null) {
    return coupon.usedCount === null ? 'Unlimited' : `${String(coupon.usedCount)} used · unlimited`;
  }
  return coupon.usedCount === null
    ? `Limit ${String(coupon.usageLimit)}`
    : `${String(coupon.usedCount)} of ${String(coupon.usageLimit)} used`;
}

/* ---------- Fee configuration form ---------- */

export interface FeeForm {
  categoryId: string;
  examCycleId: string;
  registrationFee: string;
  reattemptFee: string;
  effectiveFrom: string;
  effectiveTo: string;
  status: ConfigStatus;
}

export type FeeField = keyof FeeForm;

export function feeFormFrom(fee: FeeConfiguration | null): FeeForm {
  return {
    categoryId: fee?.categoryId ?? '',
    examCycleId: fee?.examCycleId ?? '',
    registrationFee: fee ? String(fee.registrationFee) : '',
    reattemptFee: fee ? String(fee.reattemptFee) : '',
    effectiveFrom: fee?.effectiveFrom ?? '',
    effectiveTo: fee?.effectiveTo ?? '',
    status: fee?.status ?? 'ACTIVE',
  };
}

function amountError(value: string, label: string): string | undefined {
  const text = value.trim();
  if (text === '') return `Enter the ${label}.`;
  if (!MONEY_PATTERN.test(text)) return `Enter the ${label} as a number, e.g. 1000 or 499.50.`;
  if (Number(text) > MAX_AMOUNT) return `The ${label} is too large.`;
  return undefined;
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function validateFeeForm(form: FeeForm): FieldErrors<FeeField> {
  const errors: FieldErrors<FeeField> = {};
  if (!form.categoryId) errors.categoryId = 'Choose a category.';
  if (!form.examCycleId.trim()) errors.examCycleId = 'Enter the exam cycle ID.';
  else if (!ID_PATTERN.test(form.examCycleId.trim())) {
    errors.examCycleId = 'Use letters, numbers, hyphens or underscores (up to 64).';
  }
  const fee = amountError(form.registrationFee, 'registration fee');
  if (fee) errors.registrationFee = fee;
  const reattempt = amountError(form.reattemptFee, 're-attempt fee');
  if (reattempt) errors.reattemptFee = reattempt;
  if (!form.effectiveFrom) errors.effectiveFrom = 'Choose the date the fee starts.';
  else if (!isDate(form.effectiveFrom)) errors.effectiveFrom = 'Enter a valid date.';
  if (form.effectiveTo) {
    if (!isDate(form.effectiveTo)) errors.effectiveTo = 'Enter a valid date.';
    else if (isDate(form.effectiveFrom) && form.effectiveTo < form.effectiveFrom) {
      errors.effectiveTo = 'The end date must be on or after the start date.';
    }
  }
  return errors;
}

export function feeInputFrom(form: FeeForm): FeeConfigurationInput {
  return {
    categoryId: form.categoryId,
    examCycleId: form.examCycleId.trim(),
    registrationFee: Number(form.registrationFee.trim()),
    reattemptFee: Number(form.reattemptFee.trim()),
    effectiveFrom: form.effectiveFrom,
    effectiveTo: form.effectiveTo || null,
    status: form.status,
  };
}

/* ---------- Coupon form ---------- */

export interface CouponForm {
  code: string;
  discountType: DiscountType;
  discountValue: string;
  /** `datetime-local` values in the admin's time zone. */
  validFrom: string;
  validTo: string;
  /** Empty = unlimited. */
  usageLimit: string;
  schoolIds: string[];
  status: ConfigStatus;
}

export type CouponField = keyof CouponForm;

/** ISO instant → `datetime-local` value ("2026-11-01T05:30") in local time. */
export function toLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `datetime-local` value → ISO instant (UTC). */
export function fromLocalInput(value: string): string | null {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

export function couponFormFrom(coupon: Coupon | null): CouponForm {
  return {
    code: coupon?.code ?? '',
    discountType: coupon?.discountType ?? 'PERCENTAGE',
    discountValue: coupon ? String(coupon.discountValue) : '',
    validFrom: coupon ? toLocalInput(coupon.validFrom) : '',
    validTo: coupon ? toLocalInput(coupon.validTo) : '',
    usageLimit: coupon?.usageLimit === null || !coupon ? '' : String(coupon.usageLimit),
    schoolIds: coupon?.schoolIds ?? [],
    status: coupon?.status ?? 'ACTIVE',
  };
}

export function validateCouponForm(form: CouponForm): FieldErrors<CouponField> {
  const errors: FieldErrors<CouponField> = {};
  const code = form.code.trim().toUpperCase();
  if (!code) errors.code = 'Enter a coupon code.';
  else if (!COUPON_CODE_PATTERN.test(code)) {
    errors.code = 'Use 3–32 capital letters, numbers, hyphens or underscores.';
  }
  const value = form.discountValue.trim();
  if (value === '') errors.discountValue = 'Enter the discount.';
  else if (!MONEY_PATTERN.test(value) || Number(value) <= 0) {
    errors.discountValue = 'Enter a discount greater than 0.';
  } else if (form.discountType === 'PERCENTAGE' && Number(value) > 100) {
    errors.discountValue = 'A percentage discount can be at most 100%.';
  } else if (Number(value) > MAX_AMOUNT) {
    errors.discountValue = 'The discount is too large.';
  }
  const from = fromLocalInput(form.validFrom);
  const to = fromLocalInput(form.validTo);
  if (!from) errors.validFrom = 'Choose when the coupon becomes valid.';
  if (!to) errors.validTo = 'Choose when the coupon expires.';
  else if (from && to <= from) errors.validTo = 'The expiry must be after the start.';
  const limit = form.usageLimit.trim();
  if (limit !== '' && (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 1_000_000)) {
    errors.usageLimit = 'Enter a whole number of uses (1 or more), or leave it empty.';
  }
  return errors;
}

export function couponInputFrom(form: CouponForm): CouponInput {
  return {
    code: form.code.trim().toUpperCase(),
    discountType: form.discountType,
    discountValue: Number(form.discountValue.trim()),
    validFrom: fromLocalInput(form.validFrom) ?? '',
    validTo: fromLocalInput(form.validTo) ?? '',
    usageLimit: form.usageLimit.trim() === '' ? null : Number(form.usageLimit.trim()),
    schoolIds: form.schoolIds,
    status: form.status,
  };
}

/* ---------- Backend errors ---------- */

/** Backend field errors for the form's fields (backend wording is never shown verbatim). */
export function fieldErrorsFrom<K extends string>(
  error: ApiError,
  fields: readonly K[],
): FieldErrors<K> {
  const result: FieldErrors<K> = {};
  for (const item of error.fieldErrors) {
    const field = fields.find((name) => name === item.field);
    if (field) result[field] = 'The server did not accept this value. Check it and try again.';
  }
  return result;
}

export function saveErrorText(error: ApiError, entity: 'fee' | 'coupon'): string {
  switch (error.kind) {
    case 'conflict':
      return entity === 'fee'
        ? 'Another fee configuration for this category and exam cycle overlaps these dates. Change the dates or deactivate the other configuration.'
        : 'A coupon with this code already exists. Choose a different code.';
    case 'validation':
      return 'Some values were not accepted. Check the highlighted fields and the dates.';
    case 'forbidden':
      return 'You do not have permission to change fee settings.';
    default:
      return `The changes could not be saved. ${error.userMessage}`;
  }
}

export function statusErrorText(error: ApiError): string {
  if (error.kind === 'conflict') {
    return 'The status could not be changed because it conflicts with another active configuration.';
  }
  if (error.kind === 'forbidden') return 'You do not have permission to change this status.';
  return `The status could not be changed. ${error.userMessage}`;
}
