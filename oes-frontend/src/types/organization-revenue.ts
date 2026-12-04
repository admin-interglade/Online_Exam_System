/**
 * Organization Admin revenue dashboard (oes-backend `organization-revenue` module, ADR 0016).
 * Amounts are 2-place decimal strings in one currency per response; they are never added
 * across currencies. Figures the platform does not record arrive as `Unavailable`, never zero.
 */
import { type ReportingPeriod } from '@/types/admin-dashboard';

export const PAYMENT_STATUSES = [
  'CREATED',
  'PENDING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const STATUS_GROUPS = ['COLLECTED', 'PENDING', 'FAILED'] as const;
export type StatusGroup = (typeof STATUS_GROUPS)[number];

export const PURPOSES = ['REGISTRATION_FEE', 'EXAM_FEE', 'ALL'] as const;
export type Purpose = (typeof PURPOSES)[number];

export const TREND_PERIODS = ['day', 'week', 'month'] as const;
export type TrendPeriod = (typeof TREND_PERIODS)[number];

export interface Unavailable {
  available: false;
  reason: string;
  message: string;
}

export type Availability = { available: true } | Unavailable;

export interface NamedRef {
  id: string;
  name: string;
  isActive: boolean;
}

export interface RevenueOptions {
  timeZone: string;
  today: string;
  defaultPeriod: ReportingPeriod;
  maxRangeDays: number;
  defaultCurrency: string;
  currencies: string[];
  purposes: Purpose[];
  defaultPurpose: Purpose;
  statuses: PaymentStatus[];
  methods: string[];
  trendPeriods: TrendPeriod[];
  schools: NamedRef[];
  categories: NamedRef[];
  widgets: {
    taxes: Availability;
    discounts: Availability;
    reconciliation: Availability;
  };
  filters: {
    examCycle: Availability;
    paymentMode: Availability;
    payerType: Availability;
  };
}

/** What every widget response echoes, to label its figures. */
export interface RevenueContext {
  currency: string;
  period: ReportingPeriod;
  purpose: Purpose;
  timeZone: string;
}

export interface RevenueSummary extends RevenueContext {
  gross: string;
  collectedCount: number;
  refunds: string;
  refundCount: number;
  net: string;
  taxes: Unavailable;
  undatedRefunds: { count: number; amount: string };
}

export interface TrendPoint {
  key: string;
  from: string;
  to: string;
  gross: string;
  collectedCount: number;
  refunds: string;
  refundCount: number;
  net: string;
}

export interface RevenueTrends extends RevenueContext {
  groupBy: TrendPeriod;
  examCycle: Unavailable;
  points: TrendPoint[];
}

export interface Breakdown {
  gross: string;
  collectedCount: number;
  refunds: string;
  refundCount: number;
  net: string;
  pendingAmount: string;
  pendingCount: number;
  failedAmount: string;
  failedCount: number;
}

export interface RevenueBySchool extends RevenueContext {
  items: ({ school: NamedRef | null } & Breakdown)[];
}

export interface RevenueByCategory extends RevenueContext {
  discounts: Unavailable;
  items: ({ category: NamedRef | null; paymentCount: number } & Breakdown)[];
}

export type ModeRow = { paymentCount: number } & Breakdown;

export interface RevenueByPaymentMode extends RevenueContext {
  modes: { ONLINE: ModeRow; OFFLINE: Unavailable };
  payerTypes: { INDIVIDUAL: ModeRow; SCHOOL_SPONSORED: Unavailable };
  methods: ({ method: string } & ModeRow)[];
}

export interface RevenuePaymentStatus extends RevenueContext {
  statuses: {
    status: PaymentStatus;
    group: StatusGroup;
    count: number;
    amount: string;
    refundedAmount: string;
  }[];
  groups: { group: StatusGroup; count: number; amount: string }[];
  reversals: Unavailable;
}

export interface RevenueDiscounts extends RevenueContext {
  discounts: Unavailable;
  coupons: Unavailable;
}

export interface RevenueTransaction {
  paymentId: string;
  gatewayTransactionId: string | null;
  gatewayOrderId: string | null;
  student: { id: string; name: string };
  school: { id: string; name: string } | null;
  category: { id: string; name: string } | null;
  purpose: 'REGISTRATION_FEE' | 'EXAM_FEE';
  method: string;
  currency: string;
  amount: string;
  paidAmount: string;
  refundedAmount: string;
  netAmount: string;
  status: PaymentStatus;
  statusGroup: StatusGroup;
  transactionDate: string;
  paidAt: string | null;
  lastRefundAt: string | null;
}

export interface RevenueTransactionPage extends RevenueContext {
  items: RevenueTransaction[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
  totals: {
    count: number;
    amount: string;
    paidAmount: string;
    refundedAmount: string;
    netAmount: string;
  };
}

export interface RevenueReconciliation extends RevenueContext {
  status: 'NOT_AVAILABLE';
  reconciliation: Unavailable;
  internal: {
    successfulCount: number;
    collectedAmount: string;
    refundCount: number;
    refundAmount: string;
  };
}

/** Filters shared by every widget; they live in the URL. Never an organization id. */
export interface RevenueFilters {
  range: ReportingPeriod | null;
  currency: string | null;
  purpose: Purpose | null;
  schoolId: string | null;
  categoryId: string | null;
  method: string | null;
}

export const TRANSACTION_SORTS = [
  '-transactionDate',
  'transactionDate',
  '-amount',
  'amount',
  'studentName',
  'schoolName',
  'status',
] as const;
export type TransactionSort = (typeof TRANSACTION_SORTS)[number];

export const SCHOOL_SORTS = [
  '-gross',
  '-net',
  '-refunds',
  '-collectedCount',
  '-pendingAmount',
  'name',
] as const;
export type SchoolSort = (typeof SCHOOL_SORTS)[number];
