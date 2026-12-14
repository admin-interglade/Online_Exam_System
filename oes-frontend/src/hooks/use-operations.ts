import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  monitoringService,
  OPERATIONS_KEY,
  operationsKey,
} from '@/services/monitoring/monitoring-service';
import {
  type AlertProfileUpdate,
  type AlertQuery,
  type ExamDashboardQuery,
  type ExamWindowUpdate,
  type IncidentCreate,
  type IncidentQuery,
  type IncidentUpdate,
  type LifecycleStatus,
  type MaintenanceInput,
} from '@/types/operations';

/**
 * Alerting, incident and monitoring queries and mutations. The pages render their own loading
 * and error states, so the global error toast is suppressed.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

const listOptions = {
  placeholderData: keepPreviousData,
  retry: retryServerErrors,
  meta: OWN_ERROR_UI,
} as const;

/** The exam dashboard is the live view during an exam: it re-reads every 10 seconds. */
export const EXAM_DASHBOARD_REFRESH_MS = 10_000;

export function useAlertSummary(environment: string | null, range: string) {
  return useQuery({
    queryKey: operationsKey('alert-summary', environment, range),
    queryFn: ({ signal }) => monitoringService.alertSummary(environment, range, signal),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useAlerts(query: AlertQuery) {
  return useQuery({
    queryKey: operationsKey('alerts', query),
    queryFn: ({ signal }) => monitoringService.alerts(query, signal),
    ...listOptions,
  });
}

export function useAlert(id: string) {
  return useQuery({
    queryKey: operationsKey('alert', id),
    queryFn: ({ signal }) => monitoringService.alert(id, signal),
    enabled: id !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useIncidents(query: IncidentQuery) {
  return useQuery({
    queryKey: operationsKey('incidents', query),
    queryFn: ({ signal }) => monitoringService.incidents(query, signal),
    ...listOptions,
  });
}

export function useIncident(id: string) {
  return useQuery({
    queryKey: operationsKey('incident', id),
    queryFn: ({ signal }) => monitoringService.incident(id, signal),
    enabled: id !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useExamDashboard(query: ExamDashboardQuery) {
  return useQuery({
    queryKey: operationsKey('exam-dashboard', query),
    queryFn: ({ signal }) => monitoringService.examDashboard(query, signal),
    refetchInterval: EXAM_DASHBOARD_REFRESH_MS,
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useReadinessLatest() {
  return useQuery({
    queryKey: operationsKey('readiness'),
    queryFn: ({ signal }) => monitoringService.readinessLatest(signal),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** The people an incident can be assigned to; only loaded for someone who can assign. */
export function useOperators(enabled: boolean) {
  return useQuery({
    queryKey: operationsKey('operators'),
    queryFn: ({ signal }) => monitoringService.operators(signal),
    enabled,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useMaintenanceWindows() {
  return useQuery({
    queryKey: operationsKey('maintenance'),
    queryFn: ({ signal }) => monitoringService.maintenanceWindows(signal),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useAlertProfiles() {
  return useQuery({
    queryKey: operationsKey('alert-profiles'),
    queryFn: ({ signal }) => monitoringService.alertProfiles(signal),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useExamWindows() {
  return useQuery({
    queryKey: operationsKey('exam-windows'),
    queryFn: ({ signal }) => monitoringService.examWindows(signal),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

// ---- Mutations ----------------------------------------------------------------------------

/** After a change, everything the operations screens show is re-read from the server. */
function useRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: OPERATIONS_KEY });
}

export function useAcknowledgeAlert() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => monitoringService.acknowledgeAlert(id),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useSetAlertStatus() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: { id: string; status: LifecycleStatus; note: string }) =>
      monitoringService.setAlertStatus(input.id, input.status, input.note),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useCreateIncident() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: IncidentCreate) => monitoringService.createIncident(input),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateIncident(id: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: IncidentUpdate) => monitoringService.updateIncident(id, input),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useAddIncidentNote(id: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (note: string) => monitoringService.addIncidentNote(id, note),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useRunReadiness() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (examId: string | null) => monitoringService.runReadiness(examId),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useSaveMaintenance(id: string | null) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: MaintenanceInput) =>
      id === null
        ? monitoringService.createMaintenance(input)
        : monitoringService.updateMaintenance(id, input),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useDeleteMaintenance() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => monitoringService.deleteMaintenance(id),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useSaveAlertProfiles() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (items: readonly AlertProfileUpdate[]) =>
      monitoringService.saveAlertProfiles(items),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateExamWindow() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: { examId: string; update: ExamWindowUpdate }) =>
      monitoringService.updateExamWindow(input.examId, input.update),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}
