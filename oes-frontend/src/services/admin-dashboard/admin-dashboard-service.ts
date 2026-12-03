import { http } from '@/services/api/api-client';
import { ADMIN_DASHBOARD_ENDPOINTS } from '@/services/endpoints';
import {
  type DashboardOverview,
  type ExamsSummary,
  type PaymentsSummary,
  type ProctoringSummary,
  type RegistrationsSummary,
  type ReportingPeriod,
  type StudentsSummary,
} from '@/types/admin-dashboard';

import {
  parseDashboardOverview,
  parseExamsSummary,
  parsePaymentsSummary,
  parseProctoringSummary,
  parseRegistrationsSummary,
  parseStudentsSummary,
} from './admin-dashboard-parsers';

/** `null` = the backend default (the current week). */
export type DashboardRange = ReportingPeriod | null;

const rangeKey = (range: DashboardRange) => (range ? `${range.from}..${range.to}` : 'default');

export const ADMIN_DASHBOARD_QUERY_KEYS = {
  all: ['admin-dashboard'] as const,
  overview: () => [...ADMIN_DASHBOARD_QUERY_KEYS.all, 'overview'] as const,
  students: (schoolLimit: number) =>
    [...ADMIN_DASHBOARD_QUERY_KEYS.all, 'students', schoolLimit] as const,
  registrations: (range: DashboardRange) =>
    [...ADMIN_DASHBOARD_QUERY_KEYS.all, 'registrations', rangeKey(range)] as const,
  payments: (range: DashboardRange) =>
    [...ADMIN_DASHBOARD_QUERY_KEYS.all, 'payments', rangeKey(range)] as const,
  exams: (limit: number) => [...ADMIN_DASHBOARD_QUERY_KEYS.all, 'exams', limit] as const,
  proctoring: () => [...ADMIN_DASHBOARD_QUERY_KEYS.all, 'proctoring'] as const,
};

const rangeParams = (range: DashboardRange) => (range ? { from: range.from, to: range.to } : {});

/** Portal Admin dashboard widgets. Each call is independent; every one throws ApiError. */
export const adminDashboardService = {
  async fetchOverview(signal?: AbortSignal): Promise<DashboardOverview> {
    return parseDashboardOverview(
      await http.get<unknown>(ADMIN_DASHBOARD_ENDPOINTS.overview, { signal }),
    );
  },

  async fetchStudents(schoolLimit: number, signal?: AbortSignal): Promise<StudentsSummary> {
    const payload = await http.get<unknown>(ADMIN_DASHBOARD_ENDPOINTS.students, {
      signal,
      params: { schoolLimit },
    });
    return parseStudentsSummary(payload);
  },

  async fetchRegistrations(
    range: DashboardRange,
    signal?: AbortSignal,
  ): Promise<RegistrationsSummary> {
    const payload = await http.get<unknown>(ADMIN_DASHBOARD_ENDPOINTS.registrations, {
      signal,
      params: rangeParams(range),
    });
    return parseRegistrationsSummary(payload);
  },

  async fetchPayments(range: DashboardRange, signal?: AbortSignal): Promise<PaymentsSummary> {
    const payload = await http.get<unknown>(ADMIN_DASHBOARD_ENDPOINTS.payments, {
      signal,
      params: rangeParams(range),
    });
    return parsePaymentsSummary(payload);
  },

  async fetchExams(limit: number, signal?: AbortSignal): Promise<ExamsSummary> {
    const payload = await http.get<unknown>(ADMIN_DASHBOARD_ENDPOINTS.exams, {
      signal,
      params: { limit },
    });
    return parseExamsSummary(payload);
  },

  async fetchProctoring(signal?: AbortSignal): Promise<ProctoringSummary> {
    return parseProctoringSummary(
      await http.get<unknown>(ADMIN_DASHBOARD_ENDPOINTS.proctoring, { signal }),
    );
  },
};
