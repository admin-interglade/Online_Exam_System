import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ALERT_DEFINITIONS } from '../../src/modules/operations/operations.defaults.js';

/**
 * Structure of the alerting configuration (ops/alerting), the runbooks and the operations
 * documents (docs/alerting-operations-api.md). promtool and amtool are not run here: this checks what
 * a reviewer would otherwise catch by eye.
 */
const load = createRequire(import.meta.url)('js-yaml') as { load(text: string): unknown };
const root = join(import.meta.dirname, '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const yaml = (path: string) => load.load(read(path)) as never;

interface Rule {
  alert?: string;
  record?: string;
  expr: string;
  for?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
}
interface RuleFile {
  groups: { name: string; rules: Rule[] }[];
}

const GENERATED = [
  'api',
  'exam-operations',
  'queues-workers',
  'payments',
  'database',
  'redis',
  'infrastructure',
  'certificates',
  'external-services',
];
const RUNBOOKS = [
  'exam-outage',
  'payment-gateway-failure',
  'bulk-upload-stuck',
  'proctor-ingestion-lag',
  'database-failure',
  'redis-failure',
  'queue-backlog',
  'high-api-latency',
  'certificate-expiry',
];
const rulesOf = (file: string) =>
  (yaml(`ops/alerting/rules/${file}.yml`) as RuleFile).groups.flatMap((group) => group.rules);

describe('generated alert rules', () => {
  const generated = GENERATED.flatMap((file) => rulesOf(file));

  it('has every catalog alert at three levels, with the exam variant for exam-related ones', () => {
    const names = new Set(generated.map((rule) => rule.alert));
    for (const definition of ALERT_DEFINITIONS) {
      const base = definition.key
        .split('_')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('');
      for (const level of ['Critical', 'High', 'Warning']) {
        expect(names.has(`${base}${level}`), `${base}${level}`).toBe(true);
        expect(names.has(`${base}${level}Exam`), `${base}${level}Exam`).toBe(
          definition.examRelated,
        );
      }
    }
  });

  it('gives every rule a severity, a measurement compared with the threshold in force and links', () => {
    for (const rule of generated) {
      const where = rule.alert ?? '?';
      expect(['P0', 'P1', 'P2', 'P3'], where).toContain(rule.labels?.severity);
      expect(rule.expr, where).toContain('oes:alert_threshold:effective');
      expect(rule.labels?.alert_key, where).toBeTruthy();
      for (const key of ['dashboard_url', 'logs_url', 'trace_url', 'error_url', 'runbook_url']) {
        expect(rule.annotations?.[key], `${where} ${key}`).toMatch(/^https:\/\//);
      }
      expect(rule.annotations?.summary, where).toBeTruthy();
    }
  });

  it('points every alert at an existing runbook', () => {
    for (const rule of generated) {
      const name = rule.annotations?.runbook_url?.split('/').pop()?.replace('.md', '') ?? '';
      expect(
        existsSync(join(root, 'docs', 'runbooks', `${name}.md`)),
        `${rule.alert} -> ${name}`,
      ).toBe(true);
    }
  });

  it('raises exam variants one severity and only evaluates them inside an exam window', () => {
    const order = ['P0', 'P1', 'P2', 'P3'];
    const byName = new Map(generated.map((rule) => [rule.alert, rule]));
    for (const rule of generated.filter((item) => item.labels?.exam_mode === 'true')) {
      const normal = byName.get((rule.alert ?? '').replace(/Exam$/, ''));
      expect(normal, rule.alert).toBeDefined();
      const bumped = order.indexOf(rule.labels?.severity ?? '');
      const base = order.indexOf(normal?.labels?.severity ?? '');
      expect(bumped, rule.alert).toBe(Math.max(0, base - 1));
      expect(rule.expr).toContain('oes:exam_window:active == 1');
      expect(normal?.expr).toContain('oes:exam_window:active == 0');
    }
  });

  it('labels security alerts and critical availability alerts so maintenance never suppresses them', () => {
    const auth = generated.find((rule) => rule.alert === 'AuthFailureSpikeCritical');
    expect(auth?.labels?.security).toBe('true');
    const submission = generated.find(
      (rule) => rule.alert === 'ExamSubmissionFailureRateCriticalExam',
    );
    expect(submission?.labels?.availability).toBe('critical');
    const certificate = generated.find((rule) => rule.alert === 'CertificateDaysRemainingCritical');
    expect(certificate?.labels?.security).toBe('true');
  });
});

describe('hand-written rules', () => {
  it('records the effective threshold and the exam-window flag', () => {
    const rules = rulesOf('thresholds');
    expect(rules.map((rule) => rule.record)).toEqual(
      expect.arrayContaining(['oes:exam_window:active', 'oes:alert_threshold:effective']),
    );
  });

  it('defines the main availability alerts, each with a P0/P1/P2 severity and a runbook', () => {
    const rules = rulesOf('availability');
    for (const name of [
      'ExamApiUnavailable',
      'PostgreSQLUnavailable',
      'RedisUnavailable',
      'PaymentGatewayUnavailable',
      'NotificationProviderUnavailable',
      'ObjectStorageUnavailable',
      'CdnUnavailable',
      'NodeDown',
    ]) {
      const rule = rules.find((item) => item.alert === name);
      expect(rule, name).toBeDefined();
      expect(rule?.annotations?.runbook_url, name).toMatch(/^https:\/\//);
    }
    expect(rules.find((rule) => rule.alert === 'PostgreSQLUnavailable')?.labels?.severity).toBe(
      'P0',
    );
  });

  it('has the meta alerts including maintenance', () => {
    const names = rulesOf('meta').map((rule) => rule.alert);
    expect(names).toEqual(
      expect.arrayContaining([
        'AlertThresholdsMissing',
        'MaintenanceActive',
        'MaintenanceStartingSoon',
      ]),
    );
  });
});

describe('alertmanager.yml', () => {
  interface Route {
    receiver?: string;
    matchers?: string[];
    routes?: Route[];
  }
  const config = yaml('ops/alerting/alertmanager.yml') as {
    route: Route;
    receivers: Record<string, unknown>[];
    inhibit_rules: { source_matchers: string[]; target_matchers: string[] }[];
  };
  const receivers = new Set(config.receivers.map((receiver) => receiver.name as string));
  const used = (route: Route): string[] => [
    ...(route.receiver ? [route.receiver] : []),
    ...(route.routes ?? []).flatMap(used),
  ];

  it('routes only to defined receivers and sends P0 to PagerDuty', () => {
    for (const name of used(config.route)) expect(receivers.has(name), name).toBe(true);
    const p0 = config.route.routes?.find((route) => route.matchers?.includes('severity="P0"'));
    expect(p0?.receiver).toBe('pagerduty-p0');
  });

  it('records every alert in OES and groups by alert name, service and environment', () => {
    const record = config.route.routes?.[0];
    expect(record?.receiver).toBe('oes-record');
    expect((config.route as { group_by?: string[] }).group_by).toEqual([
      'alertname',
      'service',
      'environment',
    ]);
  });

  it('never suppresses security or critical availability alerts in the maintenance rules', () => {
    const maintenance = config.inhibit_rules.filter((rule) =>
      rule.source_matchers.includes('maintenance="true"'),
    );
    expect(maintenance.length).toBeGreaterThanOrEqual(2);
    for (const rule of maintenance) {
      expect(rule.target_matchers).toContain('security!="true"');
      expect(rule.target_matchers).toContain('availability!="critical"');
    }
  });

  it('inhibits the symptoms of a database outage', () => {
    expect(
      config.inhibit_rules.some((rule) =>
        rule.source_matchers.includes('alertname="PostgreSQLUnavailable"'),
      ),
    ).toBe(true);
  });

  it('keeps every secret in a file, never inline', () => {
    const text = read('ops/alerting/alertmanager.yml');
    expect(text).not.toMatch(
      /^\s*(routing_key|service_key|api_url|auth_password|credentials|password|token)\s*:/m,
    );
    expect(text).toContain('routing_key_file');
    expect(text).toContain('credentials_file');
    expect(text).toContain('api_url_file');
  });
});

describe('promtool test files and supporting configuration', () => {
  it('parses the promtool tests and the other YAML files', () => {
    const tests = yaml('ops/alerting/tests/thresholds.test.yml') as { tests: unknown[] };
    expect(tests.tests.length).toBeGreaterThanOrEqual(3);
    for (const file of ['links', 'blackbox', 'prometheus-rules']) {
      expect(yaml(`ops/alerting/${file}.yml`)).toBeTruthy();
    }
    for (const file of readdirSync(join(root, 'ops', 'alerting', 'rules'))) {
      expect(yaml(`ops/alerting/rules/${file}`), file).toBeTruthy();
    }
  });

  it('lists every rule file in the Prometheus snippet', () => {
    const snippet = read('ops/alerting/prometheus-rules.yml');
    for (const file of readdirSync(join(root, 'ops', 'alerting', 'rules'))) {
      expect(snippet, file).toContain(file);
    }
  });
});

describe('runbooks and operations documents', () => {
  const SECTIONS = [
    '## Purpose',
    '## Symptoms',
    '## Severity',
    '## Detection and alert references',
    '## Immediate checks',
    '## Diagnostic commands and links',
    '## Mitigation',
    '## Rollback / failover',
    '## Communication',
    '## Recovery validation',
    '## Escalation criteria',
    '## Post-incident actions',
  ];

  it.each(RUNBOOKS)('runbook %s has every required section', (name) => {
    const text = read(`docs/runbooks/${name}.md`);
    for (const section of SECTIONS) expect(text, `${name}: ${section}`).toContain(section);
  });

  it('has the four operations documents and a catalog that lists every alert', () => {
    for (const file of ['on-call', 'alert-catalog', 'exam-window-checklist', 'incident-response']) {
      expect(existsSync(join(root, 'docs', 'operations', `${file}.md`)), file).toBe(true);
    }
    const catalog = read('docs/operations/alert-catalog.md');
    for (const definition of ALERT_DEFINITIONS) expect(catalog).toContain(`\`${definition.key}\``);
  });

  it('keeps personal contact details out of the on-call document', () => {
    const text = read('docs/operations/on-call.md');
    expect(text).not.toMatch(/\+\d[\d\s-]{8,}/);
    expect(text).not.toMatch(/[\w.-]+@[\w-]+\.[a-z]{2,}/i);
  });
});
