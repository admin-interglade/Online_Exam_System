/**
 * Generates the Prometheus alert rule files in ops/alerting/rules/ from the alert catalog
 * (src/modules/operations/operations.defaults.ts): one file per category, every alert at three
 * levels, compared against the threshold in force (`oes:alert_threshold:effective`, which switches
 * to the exam value while an exam window is on), with the severity, links and runbook annotations
 * the application records (docs/alerting-operations-api.md).
 *
 *   npm run alerting:generate
 *
 * The base URLs of the links come from the environment (GRAFANA_BASE_URL, LOGS_BASE_URL,
 * TRACE_BASE_URL, SENTRY_BASE_URL, RUNBOOK_BASE_URL) and default to placeholders; regenerate when
 * they change. Nothing here is applied to a Prometheus: the files are reviewed and deployed.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ALERT_DEFINITIONS,
  type AlertDefinition,
  severityFor,
} from '../src/modules/operations/operations.defaults.js';
import type { ProfileLevel, Severity } from '../src/modules/operations/operations.tables.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'ops', 'alerting', 'rules');
const base = {
  grafana: process.env.GRAFANA_BASE_URL ?? 'https://grafana.example.com',
  logs: process.env.LOGS_BASE_URL ?? 'https://logs.example.com',
  trace: process.env.TRACE_BASE_URL ?? 'https://traces.example.com',
  sentry: process.env.SENTRY_BASE_URL ?? 'https://sentry.example.com',
  runbook:
    process.env.RUNBOOK_BASE_URL ??
    'https://github.com/your-org/oes/blob/main/oes-backend/docs/runbooks',
};

interface Spec {
  /** PromQL of the measured value. Per-queue, per-provider or per-route alerts keep that label. */
  readonly expr: string;
  readonly team?: string;
  /** Labels that stop maintenance windows from silencing the alert (decision 4). */
  readonly security?: boolean;
  readonly availability?: boolean;
}

const RATE_5XX = (route: string, window = '5m') =>
  `100 * sum by (environment, service) (rate(http_requests_total{route=~"${route}", status=~"5.."}[${window}])) / sum by (environment, service) (rate(http_requests_total{route=~"${route}"}[${window}]))`;
const P = (q: number, metric: string, by = 'le, environment, service', window = '5m') =>
  `histogram_quantile(${String(q)}, sum by (${by}) (rate(${metric}_bucket[${window}])))`;
const NODE_CPU = `100 * (1 - avg by (instance, role) (rate(node_cpu_seconds_total{mode="idle"}[5m])))`;
const NODE_MEM = `100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)`;
const DISK = `100 * (1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay|squashfs"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay|squashfs"})`;

/** The measured value of each alert key (the catalog supplies thresholds, severity and runbook). */
export const SPECS: Readonly<Record<string, Spec>> = {
  api_5xx_rate: {
    expr: `100 * sum by (environment, service) (rate(http_request_errors_total{status_class="5xx"}[5m])) / sum by (environment, service) (rate(http_requests_total[5m]))`,
    availability: true,
  },
  api_p95_latency: { expr: P(0.95, 'http_request_duration_ms') },
  api_p99_latency: { expr: P(0.99, 'http_request_duration_ms') },
  api_timeout_rate: {
    expr: `100 * sum by (environment, service) (rate(http_request_timeouts_total[5m])) / sum by (environment, service) (rate(http_requests_total[5m]))`,
  },
  auth_failure_spike: {
    expr: `sum by (environment, service) (increase(auth_failure_total[5m]))`,
    security: true,
  },
  exam_start_failure_rate: { expr: RATE_5XX('.*/start'), availability: true },
  exam_paper_load_failure_rate: { expr: RATE_5XX('.*/questions'), availability: true },
  exam_answer_save_failure_rate: {
    expr: `100 * sum by (environment, service) (rate(exam_answer_save_total{result="failure"}[5m])) / sum by (environment, service) (rate(exam_answer_save_total[5m]))`,
    availability: true,
  },
  exam_answer_sync_failure_rate: {
    expr: `100 * sum by (environment, service) (rate(exam_answer_sync_failure_total[5m])) / (sum by (environment, service) (rate(exam_answer_sync_total[5m])) + sum by (environment, service) (rate(exam_answer_sync_failure_total[5m])))`,
  },
  exam_submission_failure_rate: { expr: RATE_5XX('.*/submit'), availability: true },
  exam_auto_submission_failure_rate: {
    expr: `100 * sum by (environment, service) (rate(worker_jobs_total{worker=~"exam-(timeout|auto).*", result="failure"}[10m])) / sum by (environment, service) (rate(worker_jobs_total{worker=~"exam-(timeout|auto).*"}[10m]))`,
    availability: true,
  },
  exam_resume_failure_rate: { expr: RATE_5XX('.*/resume') },
  proctor_ingestion_failure_rate: { expr: RATE_5XX('.*/proctor-events.*') },
  snapshot_processing_backlog: {
    expr: `sum by (environment, service) (queue_depth{queue="exam.snapshots", state=~"ready|delayed"})`,
  },
  evaluation_backlog: {
    expr: `sum by (environment, service) (queue_depth{queue="exam.evaluation", state=~"ready|delayed"})`,
  },
  active_sessions_drop: {
    expr: `100 * (1 - sum by (environment, service) (exam_active_attempts) / max_over_time(sum by (environment, service) (exam_active_attempts)[15m:1m])) and on() (oes:exam_window:active == 1)`,
    availability: true,
  },
  queue_depth: {
    expr: `sum by (environment, service, queue) (queue_depth{state=~"ready|delayed"})`,
  },
  queue_oldest_age: {
    expr: `max by (environment, service, queue) (queue_oldest_message_age_seconds)`,
  },
  queue_retry_rate: {
    expr: `100 * sum by (environment, service, queue) (rate(queue_retry_total[10m])) / sum by (environment, service, queue) (rate(queue_consumed_total[10m]))`,
  },
  queue_dlq_depth: { expr: `max by (environment, service, queue) (queue_dead_letter_depth)` },
  queue_consumers: {
    expr: `min by (environment, service, queue) (queue_consumers)`,
    availability: true,
  },
  payment_failure_rate: {
    expr: `100 * sum by (environment, service) (increase(payment_failure_total[10m])) / sum by (environment, service) (increase(payment_attempt_total[10m]))`,
  },
  payment_pending_count: {
    expr: `sum by (environment, service) (increase(payment_pending_total[15m]))`,
  },
  payment_refund_failure_rate: {
    expr: `100 * sum by (environment, service) (increase(payment_refund_total{result="failure"}[30m])) / sum by (environment, service) (increase(payment_refund_total[30m]))`,
  },
  payment_gateway_latency: {
    expr: P(0.95, 'payment_gateway_duration_ms', 'le, environment, service, provider'),
  },
  payment_webhook_failure_rate: { expr: RATE_5XX('.*webhook.*') },
  db_pool_utilization: {
    expr: `100 * max by (environment, service) (db_connections_active) / (max by (environment, service) (db_connections_active) + max by (environment, service) (db_connections_idle))`,
    availability: true,
  },
  db_connection_wait: { expr: P(0.95, 'db_pool_wait_time_ms') },
  db_slow_queries: { expr: `sum by (environment, service) (increase(db_slow_query_total[5m]))` },
  db_lock_waits: { expr: `sum by (environment, service) (increase(db_lock_wait_total[5m]))` },
  db_deadlocks: { expr: `sum by (environment, service) (increase(db_deadlock_total[15m]))` },
  db_cpu_percent: {
    expr: `100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle", role="database"}[5m])))`,
  },
  db_memory_percent: {
    expr: `100 * (1 - node_memory_MemAvailable_bytes{role="database"} / node_memory_MemTotal_bytes{role="database"})`,
  },
  db_storage_percent: {
    expr: `100 * (1 - node_filesystem_avail_bytes{role="database", mountpoint="/var/lib/postgresql"} / node_filesystem_size_bytes{role="database", mountpoint="/var/lib/postgresql"})`,
  },
  db_replication_lag: { expr: `max by (instance) (pg_replication_lag_seconds)` },
  redis_memory_percent: {
    expr: `100 * max by (instance) (redis_memory_used_bytes) / max by (instance) (redis_memory_max_bytes > 0)`,
  },
  redis_hit_rate: {
    expr: `100 * sum by (environment, service) (rate(cache_hits_total[10m])) / (sum by (environment, service) (rate(cache_hits_total[10m])) + sum by (environment, service) (rate(cache_misses_total[10m])))`,
  },
  redis_evictions: {
    expr: `sum by (environment, service) (increase(redis_evicted_keys_total[5m]))`,
  },
  redis_latency_p95: { expr: P(0.95, 'cache_operation_duration_ms') },
  redis_connection_failures: {
    expr: `sum by (environment, service) (increase(cache_errors_total[5m]))`,
  },
  cpu_percent: { expr: NODE_CPU },
  memory_percent: { expr: NODE_MEM },
  disk_percent: { expr: DISK },
  network_error_rate: {
    expr: `sum by (instance) (rate(node_network_receive_errs_total[5m]) + rate(node_network_transmit_errs_total[5m]))`,
  },
  container_restarts: {
    expr: `sum by (namespace, pod) (increase(kube_pod_container_status_restarts_total[15m]))`,
    availability: true,
  },
  oom_kills: {
    expr: `sum by (namespace, pod) (increase(container_oom_events_total[15m]))`,
    availability: true,
  },
  certificate_days_remaining: {
    expr: `(probe_ssl_earliest_cert_expiry - time()) / 86400`,
    security: true,
  },
  external_error_rate: {
    expr: `100 * sum by (environment, service, provider) (rate(integration_request_total{outcome="error"}[5m])) / sum by (environment, service, provider) (rate(integration_request_total[5m]))`,
  },
  external_latency: {
    expr: P(0.95, 'integration_request_duration_ms', 'le, environment, service, provider'),
  },
  storage_growth: { expr: `100 * sum(aws_s3_bucket_size_bytes) / scalar(oes:storage_quota_bytes)` },
};

const FILE_OF: Readonly<Record<AlertDefinition['category'], string>> = {
  api: 'api.yml',
  exam: 'exam-operations.yml',
  queue: 'queues-workers.yml',
  payment: 'payments.yml',
  database: 'database.yml',
  redis: 'redis.yml',
  infrastructure: 'infrastructure.yml',
  certificate: 'certificates.yml',
  external: 'external-services.yml',
};

const LEVELS: readonly ProfileLevel[] = ['critical', 'high', 'warning'];
const pascal = (key: string) =>
  key
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
const levelWord = (level: ProfileLevel) => level.charAt(0).toUpperCase() + level.slice(1);

/** One severity higher during an exam window (P0 stays P0). */
function bumped(severity: Severity): Severity {
  const order: Severity[] = ['P0', 'P1', 'P2', 'P3'];
  return order[Math.max(0, order.indexOf(severity) - 1)] ?? severity;
}

const q = (value: string) => JSON.stringify(value);

interface Rule {
  alert: string;
  expr: string;
  for: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
}

function duration(seconds: number): string {
  if (seconds === 0) return '0m';
  if (seconds % 60 === 0) return `${String(seconds / 60)}m`;
  return `${String(seconds)}s`;
}

function buildRules(definition: AlertDefinition, spec: Spec): Rule[] {
  const rules: Rule[] = [];
  const variants = definition.examRelated
    ? ([
        { exam: false, guard: 'oes:exam_window:active == 0' },
        { exam: true, guard: 'oes:exam_window:active == 1' },
      ] as const)
    : ([{ exam: false, guard: null }] as const);
  const compare = definition.direction === 'below' ? '<' : '>';
  for (const level of LEVELS) {
    for (const variant of variants) {
      const severity = severityFor(definition.baseSeverity, level);
      const finalSeverity = variant.exam ? bumped(severity) : severity;
      const thresholdSelector = `oes:alert_threshold:effective{alert="${definition.key}", level="${level}"}`;
      const measured = `(${spec.expr})`;
      const comparison = `${measured} ${compare} scalar(max(${thresholdSelector}))`;
      const expr = variant.guard ? `${comparison} and on() (${variant.guard})` : comparison;
      const labels: Record<string, string> = {
        severity: finalSeverity,
        alert_key: definition.key,
        level,
        category: definition.category,
      };
      if (variant.exam) labels.exam_mode = 'true';
      if (spec.security) labels.security = 'true';
      if (spec.availability && level === 'critical') labels.availability = 'critical';
      rules.push({
        alert: `${pascal(definition.key)}${levelWord(level)}${variant.exam ? 'Exam' : ''}`,
        expr,
        for: duration(variant.exam ? definition.forSeconds.exam : definition.forSeconds.normal),
        labels,
        annotations: {
          summary: `${definition.title} (${level}${variant.exam ? ', exam window' : ''})`,
          description: `Current value {{ $value | printf "%.2f" }} ${definition.unit}; threshold {{ with query "max(${thresholdSelector.replaceAll('"', '\\"')})" }}{{ . | first | value | printf "%.2f" }}{{ end }} ${definition.unit} (${definition.direction === 'below' ? 'alerts below it' : 'alerts above it'}).`,
          current_value: `{{ $value | printf "%.2f" }}`,
          threshold: `{{ with query "max(${thresholdSelector.replaceAll('"', '\\"')})" }}{{ . | first | value | printf "%.2f" }}{{ end }}`,
          dashboard_url: `${base.grafana}/d/oes-${definition.category}`,
          logs_url: `${base.logs}/?q=level:ERROR`,
          trace_url: `${base.trace}/search?service=oes-api&tags=error`,
          error_url: `${base.sentry}/issues/?query=is%3Aunresolved`,
          runbook_url: `${base.runbook}/${definition.runbook}.md`,
        },
      });
    }
  }
  return rules;
}

function emitRule(rule: Rule): string {
  const lines = [
    `      - alert: ${rule.alert}`,
    `        expr: ${q(rule.expr)}`,
    `        for: ${rule.for}`,
    `        labels:`,
    ...Object.entries(rule.labels).map(([key, value]) => `          ${key}: ${q(value)}`),
    `        annotations:`,
    ...Object.entries(rule.annotations).map(([key, value]) => `          ${key}: ${q(value)}`),
  ];
  return lines.join('\n');
}

function emitFile(groupName: string, rules: Rule[]): string {
  return [
    `# GENERATED by scripts/generate-alert-rules.ts from the alert catalog: do not edit by hand.`,
    `# Thresholds live in ops_alert_profiles (admin API) and reach Prometheus as oes_alert_threshold.`,
    `groups:`,
    `  - name: ${groupName}`,
    `    rules:`,
    ...rules.map(emitRule),
    ``,
  ].join('\n');
}

/** docs/operations/alert-catalog.md: every alert, its thresholds in both modes and where it is routed. */
function catalogMarkdown(): string {
  const rows = ALERT_DEFINITIONS.map((definition) => {
    const sev = LEVELS.map((level) => severityFor(definition.baseSeverity, level));
    const triple = (values: readonly number[]) =>
      `${String(values[0])} / ${String(values[1])} / ${String(values[2])} ${definition.unit}`;
    return `| \`${definition.key}\` | ${definition.title} | ${definition.category} | ${sev.join(' / ')} | ${definition.direction === 'below' ? 'below' : 'above'} | ${triple(definition.normal)} | ${triple(definition.exam)} | ${definition.examRelated ? 'yes' : 'no'} | [${definition.runbook}](../runbooks/${definition.runbook}.md) | ${FILE_OF[definition.category]} |`;
  });
  return [
    '# Alert catalog',
    '',
    'GENERATED by `npm run alerting:generate` (scripts/generate-alert-rules.ts) from the alert catalog in',
    'src/modules/operations/operations.defaults.ts. The thresholds are the **defaults**: they are stored in the',
    'database (`ops_alert_profiles`), edited in the admin API (`PUT /api/v1/admin/operations/alert-profiles`) and',
    'exported as `oes_alert_threshold`; the rules compare with the threshold in force, which switches to the',
    'exam values while an exam window is on. Severities are listed for the **critical / high / warning**',
    'level; an exam-related alert is one severity higher during an exam window (P1 becomes P0).',
    '',
    'Each alert at each level is a Prometheus rule named `<AlertKey><Level>` (and `<AlertKey><Level>Exam` for',
    'exam-related alerts). A critical level silences the high and warning level of the same alert.',
    '',
    '| Key | Alert | Category | Severity (crit / high / warn) | Fires | Normal (warn / high / crit) | Exam window (warn / high / crit) | Exam related | Runbook | Rule file |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '## Availability alerts (the main alert of an incident)',
    '',
    'Defined by hand in ops/alerting/rules/availability.yml. Each inhibits its symptoms in alertmanager.yml.',
    '',
    '| Alert | Severity | Inhibits |',
    '| --- | --- | --- |',
    '| ExamApiUnavailable | P0 | api and exam alerts |',
    '| PostgreSQLUnavailable | P0 | api, exam, payment, queue and database alerts |',
    '| RedisUnavailable | P1 | redis alerts |',
    '| PaymentGatewayUnavailable | P1 | payment and external alerts of the provider |',
    '| NotificationProviderUnavailable | P2 | external alerts |',
    '| ObjectStorageUnavailable | P1 | - |',
    '| CdnUnavailable | P1 | - |',
    '| NodeDown | P1 | infrastructure alerts of the host |',
    '',
    '## Meta alerts',
    '',
    'AlertThresholdsMissing, ApiMetricsDown, AlertWebhookRejected, ExamReadinessFailed, ExamWindowMonitoringOff,',
    'MaintenanceStartingSoon and MaintenanceActive (ops/alerting/rules/meta.yml).',
    '',
    '## Prerequisites outside the application',
    '',
    'Host, container, database and storage panels and alerts use standard exporters: node_exporter (labels',
    '`role`, `instance`), kube-state-metrics, cAdvisor, postgres_exporter, redis_exporter, blackbox_exporter',
    "(certificates, CDN) and the cloud provider's storage metrics. See ops/alerting/README.md.",
    '',
  ].join('\n');
}

function main(): void {
  mkdirSync(root, { recursive: true });
  const byFile = new Map<string, Rule[]>();
  for (const definition of ALERT_DEFINITIONS) {
    const spec = SPECS[definition.key];
    if (!spec) throw new Error(`No rule expression for alert ${definition.key}`);
    const file = FILE_OF[definition.category];
    const list = byFile.get(file) ?? [];
    list.push(...buildRules(definition, spec));
    byFile.set(file, list);
  }
  for (const [file, rules] of byFile) {
    writeFileSync(resolve(root, file), emitFile(`oes-${file.replace('.yml', '')}`, rules));
  }
  const docs = resolve(root, '..', '..', '..', 'docs', 'operations');
  mkdirSync(docs, { recursive: true });
  writeFileSync(resolve(docs, 'alert-catalog.md'), catalogMarkdown());
  process.stdout.write(
    `Wrote ${String([...byFile.values()].reduce((sum, list) => sum + list.length, 0))} rules to ${root}\n`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
