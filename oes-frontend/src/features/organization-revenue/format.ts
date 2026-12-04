import { type Purpose } from '@/types/organization-revenue';

/** "₹1,500.00" in the response's currency. Amounts are decimal strings from the backend. */
export function formatMoney(amount: string, currency: string, locale?: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(Number(amount));
}

export const PURPOSE_LABELS: Record<Purpose, string> = {
  REGISTRATION_FEE: 'Registration fees',
  EXAM_FEE: 'Exam fees',
  ALL: 'All fees',
};

/** Gateway method codes as people say them; unknown codes are shown as recorded. */
const METHOD_LABELS: Record<string, string> = {
  upi: 'UPI',
  card: 'Card',
  netbanking: 'Net banking',
  wallet: 'Wallet',
  emi: 'EMI',
  unknown: 'Not recorded',
};

export function formatMethod(method: string): string {
  return METHOD_LABELS[method] ?? method;
}
