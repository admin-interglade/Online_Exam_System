import { http } from '@/services/api/api-client';
import { OPERATIONS_ENDPOINTS as EP } from '@/services/endpoints/operations-endpoints';
import {
  type AlertPage,
  type AlertProfiles,
  type AlertProfileUpdate,
  type AlertQuery,
  type AlertSummary,
  type ExamDashboard,
  type ExamDashboardQuery,
  type ExamWindow,
  type ExamWindows,
  type ExamWindowUpdate,
  type IncidentCreate,
  type IncidentDetail,
  type IncidentPage,
  type IncidentQuery,
  type IncidentUpdate,
  type LifecycleStatus,
  type MaintenanceInput,
  type MaintenanceWindow,
  type Operator,
  type OpsAlertDetail,
  type ReadinessRun,
} from '@/types/operations';

import {
  parseAlertDetail,
  parseAlertPage,
  parseAlertProfiles,
  parseAlertSummary,
  parseExamDashboard,
  parseExamWindow,
  parseExamWindows,
  parseIncidentDetail,
  parseIncidentPage,
  parseMaintenanceWindow,
  parseMaintenanceWindows,
  parseOperators,
  parseReadiness,
} from './monitoring-parsers';

export const OPERATIONS_KEY = ['operations'] as const;
export const operationsKey = (...rest: readonly unknown[]) => [...OPERATIONS_KEY, ...rest] as const;

/** Query-string entries with a value only. */
export function compactParams(
  entries: Record<string, string | number | null | undefined>,
): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (value === null || value === undefined) continue;
    const textValue = String(value).trim();
    if (textValue !== '') params[key] = textValue;
  }
  return params;
}

/** The `from` instant of a range such as `6h` or `7d`, as ISO text (the server also accepts it). */
export function rangeStart(range: string, now: Date = new Date()): string {
  const match = /^(\d+)([mhd])$/.exec(range);
  const amount = match ? Number(match[1]) : 1;
  const unit = match ? match[2] : 'h';
  const ms = unit === 'm' ? 60_000 : unit === 'd' ? 86_400_000 : 3_600_000;
  return new Date(now.getTime() - amount * ms).toISOString();
}

export const alertParams = (query: AlertQuery) =>
  compactParams({
    status: query.status,
    severity: query.severity,
    service: query.service,
    environment: query.environment,
    from: rangeStart(query.range),
    page: query.page,
    pageSize: query.pageSize,
  });

export const incidentParams = (query: IncidentQuery) =>
  compactParams({
    status: query.status,
    severity: query.severity,
    ownerUserId: query.ownerUserId,
    page: query.page,
    pageSize: query.pageSize,
  });

/**
 * Every call throws ApiError. Lists and details are re-read after a change because what the
 * server now holds is the only truth.
 */
export const monitoringService = {
  async alertSummary(
    environment: string | null,
    range: string,
    signal?: AbortSignal,
  ): Promise<AlertSummary> {
    return parseAlertSummary(
      await http.get<unknown>(EP.alertSummary, {
        signal,
        params: compactParams({ environment, range }),
      }),
    );
  },

  async alerts(query: AlertQuery, signal?: AbortSignal): Promise<AlertPage> {
    return parseAlertPage(
      await http.get<unknown>(EP.alerts, { signal, params: alertParams(query) }),
    );
  },

  async alert(id: string, signal?: AbortSignal): Promise<OpsAlertDetail> {
    return parseAlertDetail(await http.get<unknown>(EP.alert(id), { signal }));
  },

  async acknowledgeAlert(id: string): Promise<void> {
    await http.post<unknown>(EP.acknowledgeAlert(id), {});
  },

  async setAlertStatus(id: string, status: LifecycleStatus, note: string): Promise<void> {
    await http.post<unknown>(EP.alertStatus(id), { status, note });
  },

  async incidents(query: IncidentQuery, signal?: AbortSignal): Promise<IncidentPage> {
    return parseIncidentPage(
      await http.get<unknown>(EP.incidents, { signal, params: incidentParams(query) }),
    );
  },

  async incident(id: string, signal?: AbortSignal): Promise<IncidentDetail> {
    return parseIncidentDetail(await http.get<unknown>(EP.incident(id), { signal }));
  },

  async createIncident(input: IncidentCreate): Promise<IncidentDetail> {
    return parseIncidentDetail(await http.post<unknown>(EP.incidents, input));
  },

  async updateIncident(id: string, input: IncidentUpdate): Promise<IncidentDetail> {
    return parseIncidentDetail(await http.put<unknown>(EP.incident(id), input));
  },

  async addIncidentNote(id: string, note: string): Promise<void> {
    await http.post<unknown>(EP.incidentNotes(id), { note });
  },

  async operators(signal?: AbortSignal): Promise<Operator[]> {
    return parseOperators(await http.get<unknown>(EP.operators, { signal }));
  },

  async maintenanceWindows(signal?: AbortSignal): Promise<MaintenanceWindow[]> {
    return parseMaintenanceWindows(await http.get<unknown>(EP.maintenanceWindows, { signal }));
  },

  async createMaintenance(input: MaintenanceInput): Promise<MaintenanceWindow> {
    return parseMaintenanceWindow(await http.post<unknown>(EP.maintenanceWindows, input));
  },

  async updateMaintenance(id: string, input: MaintenanceInput): Promise<MaintenanceWindow> {
    return parseMaintenanceWindow(await http.put<unknown>(EP.maintenanceWindow(id), input));
  },

  async deleteMaintenance(id: string): Promise<void> {
    await http.delete<unknown>(EP.maintenanceWindow(id));
  },

  async alertProfiles(signal?: AbortSignal): Promise<AlertProfiles> {
    return parseAlertProfiles(await http.get<unknown>(EP.alertProfiles, { signal }));
  },

  async saveAlertProfiles(items: readonly AlertProfileUpdate[]): Promise<AlertProfiles> {
    return parseAlertProfiles(await http.put<unknown>(EP.alertProfiles, { items }));
  },

  async examWindows(signal?: AbortSignal): Promise<ExamWindows> {
    return parseExamWindows(await http.get<unknown>(EP.examWindows, { signal }));
  },

  async updateExamWindow(examId: string, input: ExamWindowUpdate): Promise<ExamWindow> {
    return parseExamWindow(await http.put<unknown>(EP.examWindow(examId), input));
  },

  async examDashboard(query: ExamDashboardQuery, signal?: AbortSignal): Promise<ExamDashboard> {
    return parseExamDashboard(
      await http.get<unknown>(EP.examDashboard, {
        signal,
        params: compactParams({
          examId: query.examId,
          examCycleId: query.examCycleId,
          range: query.range,
          environment: query.environment,
        }),
      }),
    );
  },

  async readinessLatest(signal?: AbortSignal): Promise<ReadinessRun | null> {
    return parseReadiness(await http.get<unknown>(EP.readinessLatest, { signal }));
  },

  async runReadiness(examId: string | null): Promise<ReadinessRun | null> {
    return parseReadiness(
      await http.post<unknown>(EP.readinessRun, examId === null ? {} : { examId }),
    );
  },
};
