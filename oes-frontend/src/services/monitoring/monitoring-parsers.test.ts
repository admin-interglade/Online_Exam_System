import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseAlertDetail,
  parseAlertPage,
  parseAlertProfiles,
  parseAlertSummary,
  parseExamDashboard,
  parseExamWindows,
  parseIncidentDetail,
  parseIncidentPage,
  parseMaintenanceWindows,
  parseReadiness,
} from './monitoring-parsers';

const PAGE = { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 };

const ALERT = {
  id: 'a1',
  alertname: 'ExamSubmissionErrorRateHigh',
  title: 'Exam submission error rate high',
  runbook: { name: 'exam-outage', path: 'docs/runbooks/exam-outage.md' },
  severity: 'P1',
  status: 'TRIGGERED',
  service: 'exam-api',
  environment: 'production',
  route: 'POST /api/v1/student/exam-attempts/:attemptId/submit',
  summary: 'Exam submission error rate high',
  description: 'Error rate 4.8% for 6 minutes.',
  currentValue: 4.8,
  threshold: '1',
  detectedAt: '2026-12-20T10:00:00Z',
  occurrenceCount: 3,
  links: { dashboardUrl: 'https://grafana.example.org/d/1', runbookUrl: 'javascript:alert(1)' },
};

describe('alert parsers', () => {
  it('reads a page with pagination inside data', () => {
    const page = parseAlertPage({ data: { items: [ALERT], pagination: PAGE } });
    expect(page.items[0]?.alertName).toBe('ExamSubmissionErrorRateHigh');
    expect(page.items[0]?.currentValue).toBe('4.8');
    expect(page.page.totalItems).toBe(1);
  });

  it('keeps the link text as sent (the screen filters unsafe links)', () => {
    const page = parseAlertPage({ data: { items: [ALERT], pagination: PAGE } });
    expect(page.items[0]?.links.dashboardUrl).toBe('https://grafana.example.org/d/1');
    expect(page.items[0]?.links.runbookUrl).toBe('javascript:alert(1)');
  });

  it('rejects an unknown severity or a missing id', () => {
    expect(() =>
      parseAlertPage({ data: { items: [{ ...ALERT, severity: 'P9' }], pagination: PAGE } }),
    ).toThrow(ApiError);
    expect(() =>
      parseAlertPage({ data: { items: [{ ...ALERT, id: undefined }], pagination: PAGE } }),
    ).toThrow(ApiError);
  });

  it('reads the detail with its history', () => {
    const detail = parseAlertDetail({
      data: {
        ...ALERT,
        events: [
          {
            eventType: 'STATUS_CHANGED',
            fromStatus: 'TRIGGERED',
            toStatus: 'ACKNOWLEDGED',
            note: 'On it',
            actorUserId: null,
            occurredAt: '2026-12-20T10:01:00Z',
          },
        ],
      },
    });
    expect(detail.events).toHaveLength(1);
    expect(detail.events[0]?.change).toBe('TRIGGERED → ACKNOWLEDGED');
    expect(detail.events[0]?.type).toBe('STATUS_CHANGED');
    expect(detail.runbookName).toBe('exam-outage');
  });

  it('reads the summary and fills missing buckets with zero', () => {
    const summary = parseAlertSummary({
      data: {
        active: 3,
        openIncidents: 1,
        bySeverity: { P0: 1, P1: 2 },
        byStatus: { TRIGGERED: 2 },
        byService: [{ service: 'exam-api', count: 3 }],
      },
    });
    expect(summary.bySeverity).toEqual({ P0: 1, P1: 2, P2: 0, P3: 0 });
    expect(summary.byStatus.RESOLVED).toBe(0);
    expect(summary.byService[0]?.service).toBe('exam-api');
  });
});

describe('incident parsers', () => {
  const INCIDENT = {
    id: 'i1',
    number: 'INC-2026-0001',
    title: 'Submissions failing',
    severity: 'P0',
    status: 'INVESTIGATING',
    followUpActions: ['Add an alert', 42],
    ownerEmail: 'oncall@example.org',
    alertCount: 1,
  };

  it('reads a page and keeps only text follow-ups', () => {
    const page = parseIncidentPage({ data: { items: [INCIDENT], pagination: PAGE } });
    expect(page.items[0]?.number).toBe('INC-2026-0001');
    expect(page.items[0]?.followUpActions).toEqual(['Add an alert']);
  });

  it('reads the detail', () => {
    const detail = parseIncidentDetail({
      data: {
        ...INCIDENT,
        events: [],
        alerts: [
          {
            id: 'a1',
            alertname: 'HighApiLatency',
            severity: 'P2',
            status: 'TRIGGERED',
            detectedAt: '2026-12-20T10:00:00Z',
          },
        ],
      },
    });
    expect(detail.ownerUserId).toBeNull();
    expect(detail.ownerName).toBe('oncall@example.org');
    expect(detail.relatedAlerts[0]?.alertName).toBe('HighApiLatency');
  });

  it('rejects a broken status', () => {
    expect(() => parseIncidentDetail({ data: { ...INCIDENT, status: 'WAT' } })).toThrow(ApiError);
  });
});

describe('settings parsers', () => {
  it('reads maintenance windows from items or a plain list', () => {
    const row = {
      id: 'm1',
      title: 'DB upgrade',
      scope: 'database',
      startsAt: '2026-12-21T01:00:00Z',
      endsAt: '2026-12-21T02:00:00Z',
      status: 'SCHEDULED',
      phase: 'UPCOMING',
      suppress: ['HighApiLatency'],
    };
    expect(parseMaintenanceWindows({ data: { items: [row] } })).toHaveLength(1);
    expect(parseMaintenanceWindows({ data: [row] })[0]?.title).toBe('DB upgrade');
  });

  it('reads alert profiles grouped by alert', () => {
    const profiles = parseAlertProfiles({
      data: {
        examWindowActive: true,
        items: [
          {
            alertKey: 'api_p95',
            title: 'API p95 latency',
            category: 'api',
            unit: 'ms',
            direction: 'above',
            examRelated: true,
            runbook: 'high-api-latency',
            rows: [
              {
                mode: 'exam',
                level: 'warning',
                threshold: 400,
                forSeconds: 120,
                severity: 'P2',
                enabled: true,
              },
            ],
          },
        ],
      },
    });
    expect(profiles.examWindowActive).toBe(true);
    expect(profiles.items[0]?.rows[0]).toMatchObject({ mode: 'exam', threshold: 400 });
    expect(() =>
      parseAlertProfiles({
        data: {
          items: [
            {
              alertKey: 'x',
              rows: [
                { mode: 'weird', level: 'warning', threshold: 1, forSeconds: 0, severity: 'P2' },
              ],
            },
          ],
        },
      }),
    ).toThrow(ApiError);
  });

  it('reads exam windows', () => {
    const windows = parseExamWindows({
      data: {
        items: [
          {
            examId: 'e1',
            examCode: 'L1-2026',
            examName: 'Level 1 2026',
            examCycleId: 'c1',
            startTime: '2026-12-20T09:00:00Z',
            endTime: '2026-12-20T11:00:00Z',
            gracePeriodMinutes: 30,
            prepMinutes: 60,
            alertProfile: 'exam',
            enabled: true,
            state: 'ACTIVE',
            profileOn: true,
            readiness: { runId: 'r1', overall: 'ok', completedAt: null },
          },
        ],
        examWindowActive: true,
      },
    });
    expect(windows.items[0]).toMatchObject({
      state: 'ACTIVE',
      gracePeriodMinutes: 30,
      profileOn: true,
    });
    expect(windows.examWindowActive).toBe(true);
  });
});

describe('readiness and exam dashboard', () => {
  it('reads a readiness run, or none yet', () => {
    expect(parseReadiness({ data: null })).toBeNull();
    expect(parseReadiness({ data: { latest: null } })).toBeNull();
    const run = parseReadiness({
      data: {
        id: 'r1',
        startedAt: '2026-12-20T08:00:00Z',
        overall: 'warn',
        results: [{ name: 'PostgreSQL', status: 'ok', message: null, durationMs: 12 }],
      },
    });
    expect(run?.results[0]?.name).toBe('PostgreSQL');
    const wrapped = parseReadiness({
      data: {
        latest: {
          id: 'r2',
          startedAt: '2026-12-20T08:00:00Z',
          overall: 'ok',
          source: 'EXAM_WINDOW',
          results: [],
        },
      },
    });
    expect(wrapped?.source).toBe('EXAM_WINDOW');
    expect(() =>
      parseReadiness({
        data: { id: 'r1', startedAt: 'x', overall: 'bad', results: [] },
      }),
    ).toThrow(ApiError);
  });

  it('reads the exam dashboard and keeps missing numbers as null', () => {
    const dashboard = parseExamDashboard({
      data: {
        asOf: '2026-12-20T10:00:00Z',
        window: { state: 'ACTIVE', active: true },
        links: { grafanaUrl: 'https://grafana.example.org/d/infra' },
        sessions: {
          activeStudents: 940,
          activeAttempts: 940,
          byLevel: { LEVEL_1: 742, LEVEL_2: 198 },
        },
        rates: { startsPerMinute: 12.5 },
        failures: {},
        api: { p95Ms: 280 },
        queues: [
          { name: 'exam.evaluation', depth: 182, oldestAgeSeconds: 4, dlq: 0, consumers: 2 },
        ],
        workers: [{ name: 'evaluation', status: 'ok', active: 1 }],
      },
    });
    expect(dashboard.sessions.byLevel.LEVEL_1).toBe(742);
    expect(dashboard.rates.answersSavedPerMinute).toBeNull();
    expect(dashboard.queues[0]?.depth).toBe(182);
    expect(dashboard.database.available).toBeNull();
    expect(dashboard.grafanaUrl).toBe('https://grafana.example.org/d/infra');
  });

  it('rejects a dashboard without its time', () => {
    expect(() => parseExamDashboard({ data: { window: { state: 'ACTIVE' } } })).toThrow(ApiError);
  });
});
