/**
 * Alerting, incidents and exam-window monitoring (oes-backend docs/alerting-operations-api.md).
 * Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 */
const admin = '/admin/operations';
const enc = encodeURIComponent;

export const OPERATIONS_ENDPOINTS = {
  alertSummary: `${admin}/alerts/summary`,
  alerts: `${admin}/alerts`,
  alert: (id: string) => `${admin}/alerts/${enc(id)}`,
  acknowledgeAlert: (id: string) => `${admin}/alerts/${enc(id)}/acknowledge`,
  alertStatus: (id: string) => `${admin}/alerts/${enc(id)}/status`,
  incidents: `${admin}/incidents`,
  incident: (id: string) => `${admin}/incidents/${enc(id)}`,
  operators: `${admin}/operators`,
  incidentNotes: (id: string) => `${admin}/incidents/${enc(id)}/notes`,
  maintenanceWindows: `${admin}/maintenance-windows`,
  maintenanceWindow: (id: string) => `${admin}/maintenance-windows/${enc(id)}`,
  alertProfiles: `${admin}/alert-profiles`,
  examWindows: `${admin}/exam-windows`,
  examWindow: (examId: string) => `${admin}/exam-windows/${enc(examId)}`,
  examDashboard: `${admin}/exam-dashboard`,
  readinessRun: `${admin}/readiness/run`,
  readinessLatest: `${admin}/readiness/latest`,
} as const;
