import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { monitoringService } from '@/services/monitoring/monitoring-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type AlertSummary,
  type ExamDashboard,
  type IncidentDetail,
  type OpsAlert,
  type OpsAlertDetail,
  type ReadinessRun,
} from '@/types/operations';

import { OPERATIONS_PATHS } from './access';

vi.setConfig({ testTimeout: 30_000 });

const PAGE = { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 };

const alertRow = (overrides: Partial<OpsAlert> = {}): OpsAlert => ({
  id: 'al-1',
  alertName: 'ExamSubmissionErrorRateHigh',
  title: 'Exam submission error rate high',
  runbookName: 'exam-outage',
  severity: 'P1',
  status: 'TRIGGERED',
  service: 'exam-api',
  environment: 'production',
  route: 'POST /api/v1/student/exam-attempts/:attemptId/submit',
  summary: 'Exam submission error rate high',
  description: 'The error rate is above its threshold.',
  currentValue: '4.8%',
  threshold: '1%',
  startedAt: null,
  detectedAt: '2026-12-20T10:00:00Z',
  acknowledgedAt: null,
  resolvedAt: null,
  lastSeenAt: null,
  occurrenceCount: 2,
  escalationLevel: 0,
  incidentId: null,
  incidentNumber: null,
  links: {
    dashboardUrl: 'https://grafana.example.org/d/exam',
    logsUrl: 'http://insecure.example.org/logs',
    traceUrl: 'javascript:alert(1)',
    errorUrl: null,
    runbookUrl: 'https://wiki.example.org/runbooks/exam-outage',
  },
  ...overrides,
});

const alertDetail = (overrides: Partial<OpsAlertDetail> = {}): OpsAlertDetail => ({
  ...alertRow(),
  events: [{ at: '2026-12-20T10:00:00Z', type: 'TRIGGERED', change: null, note: null }],
  ...overrides,
});

const summary: AlertSummary = {
  active: 2,
  openIncidents: 1,
  bySeverity: { P0: 0, P1: 2, P2: 0, P3: 0 },
  byStatus: { TRIGGERED: 1, ACKNOWLEDGED: 1, INVESTIGATING: 0, MITIGATED: 0, RESOLVED: 4 },
  byService: [{ service: 'exam-api', count: 2 }],
};

const incident = (overrides: Partial<IncidentDetail> = {}): IncidentDetail => ({
  id: 'inc-1',
  number: 'INC-2026-0001',
  title: 'Submissions failing',
  severity: 'P0',
  status: 'INVESTIGATING',
  startedAt: '2026-12-20T10:00:00Z',
  detectedAt: '2026-12-20T10:02:00Z',
  acknowledgedAt: null,
  mitigatedAt: null,
  resolvedAt: null,
  affectedService: 'exam-api',
  affectedFunctionality: 'Exam submission',
  ownerUserId: null,
  ownerName: null,
  rootCause: null,
  resolutionNotes: null,
  followUpActions: [],
  jiraKey: null,
  runbook: null,
  environment: 'production',
  pagerdutyUrl: null,
  alertCount: 0,
  relatedAlerts: [],
  events: [],
  ...overrides,
});

const dashboard: ExamDashboard = {
  asOf: new Date().toISOString(),
  environment: 'production',
  window: { state: 'ACTIVE', active: true, examId: null, startsAt: null, endsAt: null },
  sessions: { activeStudents: 940, activeAttempts: 940, byLevel: { LEVEL_1: 742, LEVEL_2: 198 } },
  rates: { startsPerMinute: 12, answersSavedPerMinute: 18450, submissionsPerMinute: 30 },
  failures: { answerSaveFailureRate: 0.02, submissionFailureRate: 6, answerSyncFailures: 3 },
  api: { p95Ms: 280, p99Ms: 430, http5xxRate: 0.4, requestRate: 120 },
  queues: [
    { name: 'exam.evaluation', depth: 182, oldestAgeSeconds: 4, dlq: 0, consumers: 2 },
    { name: 'exam.snapshots', depth: 42, oldestAgeSeconds: 1, dlq: 3, consumers: 1 },
  ],
  evaluationBacklog: 182,
  proctorBacklog: 5,
  database: { poolActive: 12, poolIdle: 8, poolWaiting: 0, available: true },
  redis: { status: 'healthy', hitRate: 96.8 },
  process: { cpuPercent: 41, memoryPercent: 62 },
  workers: [{ name: 'evaluation', status: 'healthy', active: 1, lastRunAt: null }],
  grafanaUrl: 'https://grafana.example.org/d/infra',
};

const readiness: ReadinessRun = {
  id: 'r1',
  examId: null,
  startedAt: '2026-12-20T08:00:00Z',
  completedAt: '2026-12-20T08:00:03Z',
  overall: 'warn',
  source: 'MANUAL',
  results: [
    { name: 'PostgreSQL', status: 'ok', message: 'Reachable', durationMs: 12 },
    { name: 'TLS certificates', status: 'warn', message: '12 days left', durationMs: 90 },
  ],
};

let alertsSpy: MockInstance<typeof monitoringService.alerts>;
let ackSpy: MockInstance<typeof monitoringService.acknowledgeAlert>;
let updateSpy: MockInstance<typeof monitoringService.updateIncident>;
let runSpy: MockInstance<typeof monitoringService.runReadiness>;

function signIn(permissions: string[] = ['operations:read', 'operations:manage']) {
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Portal Admin',
      roles: ['PORTAL_ADMIN'],
      permissions,
      dashboard: 'PORTAL_ADMIN',
    }),
  );
}

async function open(url: string, ready: string | RegExp) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  await screen.findByText(ready);
}

beforeEach(() => {
  queryClient.clear();
  signIn();
  vi.spyOn(monitoringService, 'alertSummary').mockResolvedValue(summary);
  alertsSpy = vi
    .spyOn(monitoringService, 'alerts')
    .mockResolvedValue({ items: [alertRow()], page: PAGE });
  vi.spyOn(monitoringService, 'alert').mockResolvedValue(alertDetail());
  ackSpy = vi.spyOn(monitoringService, 'acknowledgeAlert').mockResolvedValue();
  vi.spyOn(monitoringService, 'incident').mockResolvedValue(incident());
  updateSpy = vi.spyOn(monitoringService, 'updateIncident').mockResolvedValue(incident());
  vi.spyOn(monitoringService, 'incidents').mockResolvedValue({ items: [incident()], page: PAGE });
  vi.spyOn(monitoringService, 'examWindows').mockResolvedValue({
    items: [],
    examWindowActive: false,
  });
  vi.spyOn(monitoringService, 'examDashboard').mockResolvedValue(dashboard);
  vi.spyOn(monitoringService, 'readinessLatest').mockResolvedValue(readiness);
  runSpy = vi.spyOn(monitoringService, 'runReadiness').mockResolvedValue(readiness);
  vi.spyOn(monitoringService, 'maintenanceWindows').mockResolvedValue([]);
  vi.spyOn(monitoringService, 'operators').mockResolvedValue([
    { id: 'admin-1', email: 'admin@example.org' },
    { id: 'op-2', email: 'oncall@example.org' },
  ]);
  vi.spyOn(monitoringService, 'alertProfiles').mockResolvedValue({
    items: [],
    examWindowActive: false,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('alert dashboard', () => {
  it('shows the counts, the alert list and a link to its page', async () => {
    await open(OPERATIONS_PATHS.alerts, 'Exam submission error rate high');
    expect(screen.getByText('Active alerts')).toBeInTheDocument();
    expect(screen.getAllByText('P1 High').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Exam submission error rate high' })).toHaveAttribute(
      'href',
      OPERATIONS_PATHS.alert('al-1'),
    );
    expect(alertsSpy).toHaveBeenCalled();
  });

  it('asks the server again with the chosen severity', async () => {
    const user = userEvent.setup();
    await open(OPERATIONS_PATHS.alerts, 'Exam submission error rate high');
    await user.click(screen.getByRole('combobox', { name: 'Severity' }));
    await user.click(await screen.findByRole('option', { name: 'P0 Critical' }));
    await waitFor(() => {
      expect(alertsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ severity: 'P0' }),
        expect.anything(),
      );
    });
  });

  it('is not available without the operations permission', async () => {
    store.dispatch(sessionCleared());
    signIn(['exams:read']);
    await act(() => router.navigate(OPERATIONS_PATHS.alerts));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    await waitFor(() => {
      expect(screen.queryByText('Exam submission error rate high')).not.toBeInTheDocument();
    });
  });
});

describe('alert details', () => {
  it('shows value against threshold and only safe https links', async () => {
    await open(OPERATIONS_PATHS.alert('al-1'), 'The error rate is above its threshold.');
    expect(screen.getByText('4.8%')).toBeInTheDocument();
    expect(screen.getByText('1%')).toBeInTheDocument();
    const links = screen.getByRole('list', { name: 'Related links' });
    expect(within(links).getByRole('link', { name: /Dashboard/ })).toHaveAttribute(
      'href',
      'https://grafana.example.org/d/exam',
    );
    expect(within(links).getByRole('link', { name: /Dashboard/ })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    );
    expect(within(links).getByRole('link', { name: /Runbook/ })).toBeInTheDocument();
    expect(within(links).queryByRole('link', { name: /Logs/ })).not.toBeInTheDocument();
    expect(within(links).queryByRole('link', { name: /Traces/ })).not.toBeInTheDocument();
  });

  it('acknowledges a triggered alert', async () => {
    const user = userEvent.setup();
    await open(OPERATIONS_PATHS.alert('al-1'), 'The error rate is above its threshold.');
    await user.click(screen.getByRole('button', { name: 'Acknowledge' }));
    await waitFor(() => {
      expect(ackSpy).toHaveBeenCalledWith('al-1');
    });
  });

  it('hides the actions from a read-only user', async () => {
    store.dispatch(sessionCleared());
    signIn(['operations:read']);
    await open(OPERATIONS_PATHS.alert('al-1'), 'The error rate is above its threshold.');
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change status' })).not.toBeInTheDocument();
  });
});

describe('incidents', () => {
  it('lists incidents and assigns one to the signed-in admin', async () => {
    const user = userEvent.setup();
    await open(OPERATIONS_PATHS.incident('inc-1'), 'Resolution record');
    await user.click(screen.getByRole('button', { name: 'Assign to me' }));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('inc-1', { ownerUserId: 'admin-1' });
    });
  });

  it('assigns the incident to a chosen operator', async () => {
    const user = userEvent.setup();
    await open(OPERATIONS_PATHS.incident('inc-1'), 'Resolution record');
    await user.click(await screen.findByRole('combobox', { name: 'Owner' }));
    await user.click(await screen.findByRole('option', { name: 'oncall@example.org' }));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('inc-1', { ownerUserId: 'op-2' });
    });
  });

  it('checks the Jira key before saving', async () => {
    const user = userEvent.setup();
    await open(OPERATIONS_PATHS.incident('inc-1'), 'Resolution record');
    await user.type(screen.getByLabelText('Jira issue'), 'bad key');
    await user.click(screen.getByRole('button', { name: 'Save record' }));
    expect(await screen.findByText('Use a key such as OES-123.')).toBeInTheDocument();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('shows the incident list', async () => {
    await open(OPERATIONS_PATHS.incidents, /INC-2026-0001: Submissions failing/);
    expect(screen.getByText('P0 Critical')).toBeInTheDocument();
  });
});

describe('exam monitoring', () => {
  it('shows the live tiles, the window mode and the queues', async () => {
    await open(OPERATIONS_PATHS.examMonitoring, /Exam window active/);
    expect(screen.getByText('Active students')).toBeInTheDocument();
    expect(screen.getAllByText('940').length).toBeGreaterThan(0);
    expect(screen.getByText('exam.evaluation')).toBeInTheDocument();
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByText('Answer-save failure rate')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Infrastructure dashboard/ })).toHaveAttribute(
      'href',
      'https://grafana.example.org/d/infra',
    );
  });
});

describe('readiness', () => {
  it('shows the latest checks and runs them again', async () => {
    const user = userEvent.setup();
    await open(OPERATIONS_PATHS.readiness, 'TLS certificates');
    expect(screen.getByText('12 days left')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Run the checks now' }));
    await waitFor(() => {
      expect(runSpy).toHaveBeenCalledWith(null);
    });
  });
});
