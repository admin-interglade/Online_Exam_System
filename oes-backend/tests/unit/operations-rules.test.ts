import { describe, expect, it } from 'vitest';

import {
  ALERT_DEFINITIONS,
  defaultProfileRows,
  severityFor,
} from '../../src/modules/operations/operations.defaults.js';
import {
  bumpSeverity,
  certificateStatus,
  daysRemaining,
  effectiveThreshold,
  examWindowState,
  fingerprintOf,
  incidentNumber,
  isReopen,
  maintenanceActive,
  normalizeAlert,
  normalizeWebhook,
  overallReadiness,
  overallWindowState,
  parseSeverity,
  percentOf,
  perMinute,
  profileOn,
  protectedFromSuppression,
  quantileFromDelta,
  safeHttpsUrl,
  transitionAllowed,
} from '../../src/modules/operations/operations.rules.js';

/**
 * The pure rules of alerting and incident response (docs/alerting-operations-api.md): the threshold
 * in force by mode, the severity bump, the lifecycle, the exam-window state machine, the Alertmanager
 * payload normalization and the dashboard arithmetic.
 */
const profile = (
  alertKey: string,
  mode: 'normal' | 'exam',
  level: 'warning' | 'high' | 'critical',
  threshold: number,
  enabled = true,
) => ({ alertKey, mode, level, threshold, forSeconds: 300, enabled });

describe('threshold in force', () => {
  const rows = [
    profile('api_p95_latency', 'normal', 'warning', 500),
    profile('api_p95_latency', 'exam', 'warning', 400),
    profile('api_p95_latency', 'normal', 'critical', 1500),
    profile('api_p95_latency', 'exam', 'critical', 500),
  ];

  it('uses the normal value outside an exam window', () => {
    expect(effectiveThreshold(rows, 'api_p95_latency', 'warning', false)?.threshold).toBe(500);
  });

  it('uses the exam value while an exam window is on', () => {
    expect(effectiveThreshold(rows, 'api_p95_latency', 'warning', true)?.threshold).toBe(400);
    expect(effectiveThreshold(rows, 'api_p95_latency', 'critical', true)?.threshold).toBe(500);
  });

  it('falls back to the normal value when the exam row is off, and to nothing when both are off', () => {
    const off = [profile('x', 'exam', 'high', 1, false), profile('x', 'normal', 'high', 9)];
    expect(effectiveThreshold(off, 'x', 'high', true)?.threshold).toBe(9);
    const none = [profile('x', 'normal', 'high', 9, false)];
    expect(effectiveThreshold(none, 'x', 'high', false)).toBeUndefined();
    expect(effectiveThreshold(rows, 'unknown', 'high', false)).toBeUndefined();
  });
});

describe('severity', () => {
  it('lowers high and warning from the base severity, never below P3', () => {
    expect(severityFor('P0', 'critical')).toBe('P0');
    expect(severityFor('P0', 'high')).toBe('P1');
    expect(severityFor('P0', 'warning')).toBe('P2');
    expect(severityFor('P2', 'warning')).toBe('P3');
    expect(severityFor('P3', 'critical')).toBe('P3');
  });

  it('raises an exam-related alert by one level while a window is on (P0 stays P0)', () => {
    expect(bumpSeverity('P1', { examRelated: true, windowActive: true })).toBe('P0');
    expect(bumpSeverity('P2', { examRelated: true, windowActive: true })).toBe('P1');
    expect(bumpSeverity('P0', { examRelated: true, windowActive: true })).toBe('P0');
    expect(bumpSeverity('P1', { examRelated: true, windowActive: false })).toBe('P1');
    expect(bumpSeverity('P1', { examRelated: false, windowActive: true })).toBe('P1');
  });

  it('reads severities from the labels of a monitoring platform', () => {
    expect(parseSeverity('P1')).toBe('P1');
    expect(parseSeverity('critical')).toBe('P0');
    expect(parseSeverity('warning')).toBe('P2');
    expect(parseSeverity('nonsense')).toBe('P2');
    expect(parseSeverity(undefined)).toBe('P2');
  });
});

describe('alert catalog defaults', () => {
  it('has unique keys and ordered thresholds in both modes', () => {
    const keys = ALERT_DEFINITIONS.map((definition) => definition.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const definition of ALERT_DEFINITIONS) {
      for (const mode of ['normal', 'exam'] as const) {
        const [warning, high, critical] = definition[mode];
        if (definition.direction === 'below') {
          expect(warning, `${definition.key} ${mode}`).toBeGreaterThanOrEqual(high);
          expect(high, `${definition.key} ${mode}`).toBeGreaterThanOrEqual(critical);
        } else {
          expect(warning, `${definition.key} ${mode}`).toBeLessThanOrEqual(high);
          expect(high, `${definition.key} ${mode}`).toBeLessThanOrEqual(critical);
        }
      }
    }
  });

  it('is stricter during an exam window for the ticket examples', () => {
    const p95 = ALERT_DEFINITIONS.find((item) => item.key === 'api_p95_latency');
    expect(p95?.normal[0]).toBe(500);
    expect(p95?.exam[0]).toBe(400);
    expect(p95?.exam[2]).toBe(500);
    const disk = ALERT_DEFINITIONS.find((item) => item.key === 'disk_percent');
    expect(disk?.normal).toEqual([70, 80, 90]);
    const certificate = ALERT_DEFINITIONS.find((item) => item.key === 'certificate_days_remaining');
    expect(certificate?.normal).toEqual([30, 14, 7]);
    expect(certificate?.direction).toBe('below');
  });

  it('produces one default row per alert, mode and level', () => {
    expect(defaultProfileRows()).toHaveLength(ALERT_DEFINITIONS.length * 2 * 3);
  });
});

describe('lifecycle', () => {
  it('moves forward only and accepts a repeat', () => {
    expect(transitionAllowed('TRIGGERED', 'ACKNOWLEDGED', 'alert')).toBe(true);
    expect(transitionAllowed('TRIGGERED', 'MITIGATED', 'alert')).toBe(true);
    expect(transitionAllowed('INVESTIGATING', 'ACKNOWLEDGED', 'alert')).toBe(false);
    expect(transitionAllowed('ACKNOWLEDGED', 'ACKNOWLEDGED', 'alert')).toBe(true);
  });

  it('reopens a resolved incident to INVESTIGATING only', () => {
    expect(transitionAllowed('RESOLVED', 'INVESTIGATING', 'incident')).toBe(true);
    expect(transitionAllowed('RESOLVED', 'TRIGGERED', 'incident')).toBe(false);
    expect(transitionAllowed('RESOLVED', 'INVESTIGATING', 'alert')).toBe(false);
    expect(isReopen('RESOLVED', 'INVESTIGATING')).toBe(true);
    expect(isReopen('TRIGGERED', 'ACKNOWLEDGED')).toBe(false);
  });

  it('numbers incidents by year', () => {
    expect(incidentNumber(2026, 7)).toBe('INC-2026-0007');
    expect(incidentNumber(2026, 12345)).toBe('INC-2026-12345');
  });
});

describe('exam window state machine', () => {
  const window = {
    start: new Date('2026-12-15T09:00:00Z'),
    end: new Date('2026-12-15T12:00:00Z'),
    prepMinutes: 60,
    graceMinutes: 30,
  };
  const at = (iso: string) => examWindowState(new Date(iso), window);

  it('walks SCHEDULED, PREPARING, ACTIVE, GRACE, DONE', () => {
    expect(at('2026-12-14T09:00:00Z')).toBe('SCHEDULED');
    expect(at('2026-12-15T07:59:59Z')).toBe('SCHEDULED');
    expect(at('2026-12-15T08:00:00Z')).toBe('PREPARING');
    expect(at('2026-12-15T08:59:59Z')).toBe('PREPARING');
    expect(at('2026-12-15T09:00:00Z')).toBe('ACTIVE');
    expect(at('2026-12-15T11:59:59Z')).toBe('ACTIVE');
    expect(at('2026-12-15T12:00:00Z')).toBe('GRACE');
    expect(at('2026-12-15T12:29:59Z')).toBe('GRACE');
    expect(at('2026-12-15T12:30:00Z')).toBe('DONE');
  });

  it('turns the exam profile on from preparation to the end of the grace period', () => {
    expect(profileOn('SCHEDULED')).toBe(false);
    expect(profileOn('PREPARING')).toBe(true);
    expect(profileOn('ACTIVE')).toBe(true);
    expect(profileOn('GRACE')).toBe(true);
    expect(profileOn('DONE')).toBe(false);
  });

  it('reports the most significant state of several windows', () => {
    expect(overallWindowState(['SCHEDULED', 'ACTIVE', 'DONE'])).toBe('ACTIVE');
    expect(overallWindowState(['DONE', 'PREPARING'])).toBe('PREPARING');
    expect(overallWindowState([])).toBe('NONE');
  });
});

describe('maintenance', () => {
  const now = new Date('2026-12-15T10:00:00Z');
  const window = (
    startsAt: string,
    endsAt: string,
    status: 'SCHEDULED' | 'CANCELLED' = 'SCHEDULED',
  ) => ({
    scope: 'all',
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
    status,
  });

  it('is active between its start and end and not once cancelled', () => {
    expect(maintenanceActive(window('2026-12-15T09:00:00Z', '2026-12-15T11:00:00Z'), now)).toBe(
      true,
    );
    expect(maintenanceActive(window('2026-12-15T11:00:00Z', '2026-12-15T12:00:00Z'), now)).toBe(
      false,
    );
    expect(maintenanceActive(window('2026-12-15T08:00:00Z', '2026-12-15T10:00:00Z'), now)).toBe(
      false,
    );
    expect(
      maintenanceActive(window('2026-12-15T09:00:00Z', '2026-12-15T11:00:00Z', 'CANCELLED'), now),
    ).toBe(false);
  });

  it('never suppresses security or critical availability alerts', () => {
    expect(protectedFromSuppression({ security: 'true' })).toBe(true);
    expect(protectedFromSuppression({ availability: 'critical' })).toBe(true);
    expect(protectedFromSuppression({ category: 'api' })).toBe(false);
  });
});

describe('Alertmanager payload', () => {
  const raw = {
    status: 'firing',
    fingerprint: 'abc123def456',
    labels: {
      alertname: 'QueueDepthCritical',
      severity: 'P1',
      service: 'oes-api',
      environment: 'production',
      queue: 'exam.evaluation',
      instance: '10.0.0.5:8080',
      student_email: 'secret@example.com',
    },
    annotations: {
      summary: 'Queue depth high (critical)',
      description: 'Current value 6000 messages. Contact a***@example.com or Bearer abc.def.ghi',
      current_value: '6000.00',
      threshold: '5000.00',
      runbook_url: 'https://runbooks.example.com/queue-backlog.md',
      dashboard_url: 'http://insecure.example.com/dash',
      logs_url: 'javascript:alert(1)',
    },
    startsAt: '2026-12-15T10:00:00Z',
  };

  it('keeps allow-listed labels only and drops instance addresses and anything personal', () => {
    const alert = normalizeAlert(raw);
    expect(alert?.labels).toEqual({
      alertname: 'QueueDepthCritical',
      severity: 'P1',
      service: 'oes-api',
      environment: 'production',
      queue: 'exam.evaluation',
    });
    expect(JSON.stringify(alert)).not.toContain('10.0.0.5');
    expect(JSON.stringify(alert)).not.toContain('secret@example.com');
  });

  it('keeps https links only and sanitizes the text', () => {
    const alert = normalizeAlert(raw);
    expect(alert?.links).toEqual({ runbook_url: 'https://runbooks.example.com/queue-backlog.md' });
    expect(alert?.description).not.toMatch(/Bearer abc/);
    expect(safeHttpsUrl('https://user:pw@example.com/x')).toBeNull();
    expect(safeHttpsUrl('ftp://example.com')).toBeNull();
    expect(safeHttpsUrl('https://example.com/ok')).toBe('https://example.com/ok');
  });

  it('reads severity, status, fingerprint and the dates', () => {
    const alert = normalizeAlert(raw);
    expect(alert?.severity).toBe('P1');
    expect(alert?.status).toBe('firing');
    expect(alert?.fingerprint).toBe('abc123def456');
    expect(alert?.startsAt.toISOString()).toBe('2026-12-15T10:00:00.000Z');
    const resolved = normalizeAlert({ ...raw, status: 'resolved', endsAt: '2026-12-15T10:20:00Z' });
    expect(resolved?.status).toBe('resolved');
    expect(resolved?.endsAt?.toISOString()).toBe('2026-12-15T10:20:00.000Z');
  });

  it('derives a stable fingerprint when none is sent and skips alerts without a name', () => {
    const without = { ...raw, fingerprint: undefined };
    expect(normalizeAlert(without)?.fingerprint).toBe(normalizeAlert(without)?.fingerprint);
    expect(fingerprintOf({ a: '1' })).not.toBe(fingerprintOf({ a: '2' }));
    expect(normalizeAlert({ labels: {} })).toBeNull();
    expect(normalizeAlert('nope')).toBeNull();
  });

  it('counts unusable alerts of a webhook body and caps their number', () => {
    const body = { status: 'firing', alerts: [raw, { labels: {} }, 7] };
    const { alerts, skipped } = normalizeWebhook(body);
    expect(alerts).toHaveLength(1);
    expect(skipped).toBe(2);
    const many = { alerts: Array.from({ length: 500 }, () => raw) };
    expect(normalizeWebhook(many).alerts.length).toBeLessThanOrEqual(200);
    expect(normalizeWebhook(null).alerts).toEqual([]);
  });
});

describe('readiness and certificates', () => {
  it('is fail when any check fails, warn when one warns, else ok', () => {
    const result = (status: 'ok' | 'warn' | 'fail' | 'skipped') => ({
      name: 'x',
      status,
      message: '',
      durationMs: 1,
    });
    expect(overallReadiness([result('ok'), result('skipped')])).toBe('ok');
    expect(overallReadiness([result('ok'), result('warn')])).toBe('warn');
    expect(overallReadiness([result('warn'), result('fail')])).toBe('fail');
  });

  it('classifies certificate expiry at 30 and 7 days', () => {
    expect(certificateStatus(45)).toBe('ok');
    expect(certificateStatus(30)).toBe('warn');
    expect(certificateStatus(8)).toBe('warn');
    expect(certificateStatus(7)).toBe('fail');
    expect(certificateStatus(-1)).toBe('fail');
    expect(daysRemaining(new Date('2027-01-10T00:00:00Z'), new Date('2026-12-31T12:00:00Z'))).toBe(
      9,
    );
  });
});

describe('dashboard arithmetic', () => {
  const bounds = [10, 100, 1000, Infinity];

  it('interpolates a quantile from the histogram delta', () => {
    const before = { bounds, cumulative: [0, 0, 0, 0] };
    const now = { bounds, cumulative: [50, 90, 100, 100] };
    // 100 requests: p50 falls in the 10 ms bucket (50 of them are <= 10 ms).
    expect(quantileFromDelta(now, before, 0.5)).toBe(10);
    // p95 falls in the 100-1000 bucket: 90 are <= 100, 10 more up to 1000.
    expect(quantileFromDelta(now, before, 0.95)).toBe(550);
  });

  it('uses only the requests of the range and is null without any', () => {
    const before = { bounds, cumulative: [50, 90, 100, 100] };
    const now = { bounds, cumulative: [50, 90, 100, 100] };
    expect(quantileFromDelta(now, before, 0.95)).toBeNull();
    const later = { bounds, cumulative: [60, 100, 110, 110] };
    expect(quantileFromDelta(later, before, 0.95)).toBe(10);
  });

  it('computes rates and percentages with two decimals', () => {
    expect(perMinute(30, 900)).toBe(2);
    expect(perMinute(1, 0)).toBeNull();
    expect(perMinute(-1, 60)).toBeNull();
    expect(percentOf(1, 3)).toBe(33.33);
    expect(percentOf(0, 0)).toBeNull();
  });
});
