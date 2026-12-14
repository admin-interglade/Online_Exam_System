#!/usr/bin/env node
/**
 * Generates the six Grafana dashboards of docs/apm-tracing-metrics-api.md into ./dashboards.
 * The JSON files are the deliverable; this script only keeps their panels consistent (variables,
 * datasource, layout). Run it after changing a panel:  node generate-dashboards.mjs
 *
 * Every query uses the metric names of the contract (src/observability/metric-names.ts) and the
 * variables $environment, $service, $route, $method and $status. Nothing here needs more than
 * Prometheus; the infrastructure dashboard also expects node_exporter / cAdvisor / kube-state-
 * metrics (or the CloudWatch exporter): see ../README.md "Prerequisites".
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'dashboards');
mkdirSync(out, { recursive: true });

const DS = { type: 'prometheus', uid: '${datasource}' };
const F = 'environment=~"$environment",service=~"$service"';
const R = `${F},route=~"$route",method=~"$method"`;

let nextId = 1;
const panels = [];
let x = 0;
let y = 0;
let rowHeight = 0;

function place(width, height) {
  if (x + width > 24) {
    x = 0;
    y += rowHeight;
    rowHeight = 0;
  }
  const pos = { x, y, w: width, h: height };
  x += width;
  rowHeight = Math.max(rowHeight, height);
  return pos;
}

function target(expr, legend, refId) {
  return { datasource: DS, expr, legendFormat: legend ?? '', refId, editorMode: 'code' };
}

function timeseries(title, queries, unit = 'short', width = 12, description = '') {
  panels.push({
    id: nextId++,
    type: 'timeseries',
    title,
    description,
    datasource: DS,
    gridPos: place(width, 8),
    fieldConfig: { defaults: { unit, custom: { lineWidth: 1, fillOpacity: 10 } }, overrides: [] },
    options: { legend: { displayMode: 'list', placement: 'bottom' }, tooltip: { mode: 'multi' } },
    targets: queries.map(([expr, legend], i) => target(expr, legend, String.fromCharCode(65 + i))),
  });
}

function stat(title, expr, unit = 'short', width = 6, thresholds) {
  panels.push({
    id: nextId++,
    type: 'stat',
    title,
    datasource: DS,
    gridPos: place(width, 4),
    fieldConfig: {
      defaults: {
        unit,
        thresholds: thresholds ?? { mode: 'absolute', steps: [{ color: 'green', value: null }] },
      },
      overrides: [],
    },
    options: { reduceOptions: { calcs: ['lastNotNull'] }, colorMode: 'value' },
    targets: [target(expr, '', 'A')],
  });
}

function table(title, expr, width = 12) {
  panels.push({
    id: nextId++,
    type: 'table',
    title,
    datasource: DS,
    gridPos: place(width, 8),
    targets: [{ ...target(expr, '', 'A'), format: 'table', instant: true }],
    transformations: [{ id: 'organize', options: { excludeByName: { Time: true } } }],
  });
}

const q = (p, expr) => `histogram_quantile(${p}, ${expr})`;
const rate = (metric, filter, window = '5m') => `rate(${metric}{${filter}}[${window}])`;

function variable(name, query, includeAll = true) {
  return {
    name,
    type: 'query',
    datasource: DS,
    query: { query, refId: `var_${name}` },
    definition: query,
    refresh: 2,
    includeAll,
    allValue: '.*',
    multi: true,
    current: includeAll ? { text: 'All', value: '$__all' } : {},
    sort: 1,
  };
}

function dashboard(uid, title, description, extraVars = []) {
  const doc = {
    uid,
    title,
    description,
    tags: ['oes', 'apm'],
    timezone: 'browser',
    schemaVersion: 39,
    version: 1,
    editable: true,
    refresh: '30s',
    time: { from: 'now-1h', to: 'now' },
    timepicker: { refresh_intervals: ['10s', '30s', '1m', '5m'] },
    templating: {
      list: [
        {
          name: 'datasource',
          type: 'datasource',
          query: 'prometheus',
          label: 'Data source',
          current: {},
        },
        variable('environment', 'label_values(http_requests_total, environment)'),
        variable('service', 'label_values(http_requests_total{environment=~"$environment"}, service)'),
        ...extraVars,
      ],
    },
    annotations: { list: [] },
    panels: [...panels],
  };
  writeFileSync(join(out, `${uid}.json`), `${JSON.stringify(doc, null, 2)}\n`);
  panels.length = 0;
  nextId = 1;
  x = 0;
  y = 0;
  rowHeight = 0;
}

const routeVars = [
  variable('route', `label_values(http_requests_total{${F}}, route)`),
  variable('method', `label_values(http_requests_total{${F}}, method)`),
  variable('status', `label_values(http_requests_total{${F}}, status)`),
];

// 1. API performance ----------------------------------------------------------------------------
{
  const dur = `sum by (le) (rate(http_request_duration_ms_bucket{${R}}[5m]))`;
  stat('Request rate', `sum(${rate('http_requests_total', `${R},status=~"$status"`)})`, 'reqps');
  stat(
    'Error rate',
    `100 * sum(${rate('http_request_errors_total', R)}) / sum(${rate('http_requests_total', R)})`,
    'percent',
    6,
    { mode: 'absolute', steps: [{ color: 'green', value: null }, { color: 'red', value: 5 }] },
  );
  stat('p95 latency', q(0.95, dur), 'ms', 6);
  stat('Active requests', `sum(http_request_active{${F}})`, 'short', 6);
  timeseries('Request rate by status', [
    [`sum by (status) (${rate('http_requests_total', `${R},status=~"$status"`)})`, '{{status}}'],
  ], 'reqps');
  timeseries('Latency percentiles', [
    [q(0.5, dur), 'p50'],
    [q(0.95, dur), 'p95'],
    [q(0.99, dur), 'p99'],
  ], 'ms');
  timeseries('4xx and 5xx rate', [
    [`sum(${rate('http_request_errors_total', `${R},status_class="4xx"`)})`, '4xx'],
    [`sum(${rate('http_request_errors_total', `${R},status_class="5xx"`)})`, '5xx'],
    [`sum(${rate('http_request_timeouts_total', F)})`, 'timeouts'],
  ], 'reqps');
  timeseries('Throughput by method', [
    [`sum by (method) (${rate('http_requests_total', R)})`, '{{method}}'],
  ], 'reqps');
  table(
    'Slowest endpoints (p95, ms)',
    `topk(15, ${q(0.95, `sum by (le, route, method) (rate(http_request_duration_ms_bucket{${R}}[5m]))`)})`,
  );
  table(
    'Busiest endpoints (req/s)',
    `topk(15, sum by (route, method) (${rate('http_requests_total', R)}))`,
  );
  timeseries('Validation and authorization failures', [
    [`sum(${rate('validation_failure_total', F)})`, 'validation'],
    [`sum by (status) (${rate('authorization_failure_total', F)})`, 'auth {{status}}'],
  ], 'reqps');
  timeseries('Browser: API request p95 (route)', [
    [
      q(0.95, `sum by (le, route) (rate(frontend_api_request_duration_ms_bucket{${F}}[5m]))`),
      '{{route}}',
    ],
  ], 'ms');
  dashboard('oes-api-performance', 'OES / API Performance', 'RED metrics per route template.', routeVars);
}

// 2. Exam operations ----------------------------------------------------------------------------
{
  const lvl = (m, w = '1m') => `sum(${rate(m, F, w)}) * 60`;
  stat('Active exam attempts', `sum(exam_active_attempts{${F}})`, 'short', 6);
  stat('Active students', `max(exam_active_students{${F}})`, 'short', 6);
  stat(
    'Answer save success rate',
    `100 * sum(${rate('exam_answer_save_total', `${F},result="success"`)}) / sum(${rate('exam_answer_save_total', F)})`,
    'percent',
    6,
  );
  stat(
    'p95 answer save latency',
    q(0.95, `sum by (le) (rate(exam_answer_save_duration_ms_bucket{${F}}[5m]))`),
    'ms',
    6,
  );
  timeseries('Active sessions by level', [[`sum by (level) (exam_active_attempts{${F}})`, '{{level}}']]);
  timeseries('Exam starts per minute', [
    [`sum by (level) (${rate('exam_start_total', F, '1m')}) * 60`, '{{level}}'],
    [lvl('exam_resume_total'), 'resumes'],
  ]);
  timeseries('Answers saved per minute', [
    [`sum by (result) (${rate('exam_answer_save_total', F, '1m')}) * 60`, '{{result}}'],
  ]);
  timeseries('Answer synchronization', [
    [`sum by (result) (${rate('exam_answer_sync_total', F, '1m')}) * 60`, '{{result}}'],
    [lvl('exam_answer_sync_failure_total'), 'failed'],
  ]);
  timeseries('Submissions per minute', [
    [`sum by (type) (${rate('exam_submission_total', F, '1m')}) * 60`, '{{type}}'],
    [lvl('exam_auto_submission_total'), 'auto (time up)'],
  ]);
  timeseries('Interrupted sessions and disconnects', [
    [`sum by (reason) (${rate('exam_sessions_interrupted_total', F, '5m')}) * 60`, '{{reason}}'],
    [lvl('exam_network_disconnect_total', '5m'), 'network disconnects'],
  ]);
  timeseries('Proctoring events per minute', [
    [`sum by (type) (${rate('exam_proctor_event_total', F, '5m')}) * 60`, '{{type}}'],
  ]);
  timeseries('Snapshots', [
    [`sum by (result) (${rate('exam_snapshot_upload_total', F, '5m')}) * 60`, 'upload {{result}}'],
    [`sum by (result) (${rate('exam_snapshot_processing_total', F, '5m')}) * 60`, 'processing {{result}}'],
  ]);
  timeseries('Latency p95', [
    [q(0.95, `sum by (le) (rate(exam_paper_fetch_duration_ms_bucket{${F}}[5m]))`), 'paper fetch'],
    [q(0.95, `sum by (le) (rate(exam_answer_sync_duration_ms_bucket{${F}}[5m]))`), 'answer sync'],
    [q(0.95, `sum by (le) (rate(exam_proctor_event_duration_ms_bucket{${F}}[5m]))`), 'proctor event'],
    [q(0.95, `sum by (le) (rate(exam_submission_duration_ms_bucket{${F}}[5m]))`), 'submission'],
    [q(0.95, `sum by (le) (rate(exam_evaluation_duration_ms_bucket{${F}}[5m]))`), 'evaluation'],
  ], 'ms');
  timeseries('Evaluation backlog', [
    [`sum by (state) (queue_depth{${F},queue="evaluation"})`, '{{state}}'],
    [`max(queue_oldest_message_age_seconds{${F},queue="evaluation"})`, 'oldest (s)'],
  ]);
  dashboard('oes-exam-operations', 'OES / Exam Operations', 'Live exam sessions, answers, submissions, proctoring and evaluation.');
}

// 3. Queue and workers --------------------------------------------------------------------------
{
  timeseries('Queue depth', [[`sum by (queue, state) (queue_depth{${F}})`, '{{queue}} {{state}}']]);
  timeseries('Oldest message age (s)', [[`max by (queue) (queue_oldest_message_age_seconds{${F}})`, '{{queue}}']], 's');
  timeseries('Published and consumed per second', [
    [`sum by (queue) (${rate('queue_published_total', F)})`, 'published {{queue}}'],
    [`sum by (queue) (${rate('queue_consumed_total', F)})`, 'consumed {{queue}}'],
  ], 'ops');
  timeseries('Processing latency p95', [
    [q(0.95, `sum by (le, queue) (rate(queue_processing_duration_ms_bucket{${F}}[5m]))`), '{{queue}}'],
  ], 'ms');
  timeseries('Retries and failures', [
    [`sum by (queue) (${rate('queue_retry_total', F)})`, 'retry {{queue}}'],
    [`sum by (queue) (${rate('queue_failed_total', F)})`, 'dead letter {{queue}}'],
  ], 'ops');
  timeseries('Dead-letter queue depth', [[`sum by (queue) (queue_dead_letter_depth{${F}})`, '{{queue}}']]);
  timeseries('Consumers', [[`sum by (queue) (queue_consumers{${F}})`, '{{queue}}']]);
  timeseries('Worker jobs per second', [
    [`sum by (worker, result) (${rate('worker_jobs_total', F)})`, '{{worker}} {{result}}'],
  ], 'ops');
  timeseries('Worker job duration p95', [
    [q(0.95, `sum by (le, worker) (rate(worker_job_duration_ms_bucket{${F}}[5m]))`), '{{worker}}'],
  ], 'ms');
  timeseries('Active jobs', [[`sum by (worker) (worker_jobs_active{${F}})`, '{{worker}}']]);
  timeseries('Worker health (1 = last run ok)', [[`min by (worker) (worker_health{${F}})`, '{{worker}}']]);
  timeseries('Worker error ratio', [
    [`sum by (worker) (${rate('worker_jobs_total', `${F},result="failure"`)}) / sum by (worker) (${rate('worker_jobs_total', F)})`, '{{worker}}'],
  ], 'percentunit');
  dashboard('oes-queue-workers', 'OES / Queue and Workers', 'Message queues, dead letters and background workers.');
}

// 4. Database and cache -------------------------------------------------------------------------
{
  const dq = `sum by (le) (rate(db_query_duration_ms_bucket{${F}}[5m]))`;
  stat('Active connections', `sum(db_connections_active{${F}})`, 'short', 6);
  stat('Waiting for a connection', `sum(db_pool_waiting{${F}})`, 'short', 6, {
    mode: 'absolute',
    steps: [{ color: 'green', value: null }, { color: 'red', value: 1 }],
  });
  stat(
    'Cache hit rate',
    `100 * sum(${rate('cache_hits_total', F)}) / (sum(${rate('cache_hits_total', F)}) + sum(${rate('cache_misses_total', F)}))`,
    'percent',
    6,
  );
  stat('Redis up', `min(redis_up{${F}})`, 'short', 6);
  timeseries('Connections', [
    [`sum(db_connections_active{${F}})`, 'active'],
    [`sum(db_connections_idle{${F}})`, 'idle'],
    [`sum(db_pool_waiting{${F}})`, 'waiting'],
  ]);
  timeseries('Pool wait p95', [[q(0.95, `sum by (le) (rate(db_pool_wait_time_ms_bucket{${F}}[5m]))`), 'wait']], 'ms');
  timeseries('Query latency', [
    [q(0.5, dq), 'p50'],
    [q(0.95, dq), 'p95'],
    [q(0.99, dq), 'p99'],
  ], 'ms');
  timeseries('Queries per second', [[`sum by (operation) (${rate('db_query_total', F)})`, '{{operation}}']], 'ops');
  timeseries('Slow queries per second', [[`sum by (operation) (${rate('db_slow_query_total', F)})`, '{{operation}}']], 'ops');
  timeseries('Transaction duration p95', [
    [q(0.95, `sum by (le, outcome) (rate(db_transaction_duration_ms_bucket{${F}}[5m]))`), '{{outcome}}'],
  ], 'ms');
  timeseries('Lock waits, deadlocks and errors', [
    [`sum(${rate('db_lock_wait_total', F)})`, 'lock waits'],
    [`sum(${rate('db_deadlock_total', F)})`, 'deadlocks'],
    [`sum by (class) (${rate('db_errors_total', F)})`, 'errors {{class}}'],
  ], 'ops');
  timeseries('Cache hits and misses', [
    [`sum by (category) (${rate('cache_hits_total', F)})`, 'hit {{category}}'],
    [`sum by (category) (${rate('cache_misses_total', F)})`, 'miss {{category}}'],
  ], 'ops');
  timeseries('Cache latency p95', [
    [q(0.95, `sum by (le, operation) (rate(cache_operation_duration_ms_bucket{${F}}[5m]))`), '{{operation}}'],
  ], 'ms');
  timeseries('Cache errors', [[`sum by (operation) (${rate('cache_errors_total', F)})`, '{{operation}}']], 'ops');
  timeseries('Redis clients and memory', [
    [`max(redis_connected_clients{${F}})`, 'clients'],
    [`max(redis_memory_used_bytes{${F}})`, 'memory bytes'],
  ]);
  timeseries('Redis evictions and expirations', [
    [`sum(${rate('redis_evicted_keys_total', F)})`, 'evicted'],
    [`sum(${rate('redis_expired_keys_total', F)})`, 'expired'],
  ], 'ops');
  dashboard('oes-database-cache', 'OES / Database and Cache', 'PostgreSQL pool and queries, Redis hit rate and latency.');
}

// 5. Infrastructure -----------------------------------------------------------------------------
{
  const infra = [variable('namespace', 'label_values(kube_pod_info, namespace)'), variable('pod', 'label_values(kube_pod_info{namespace=~"$namespace"}, pod)')];
  timeseries('Process CPU (cores)', [[`sum by (instance) (rate(process_cpu_seconds_total{${F}}[5m]))`, '{{instance}}']], 'short');
  timeseries('Process memory (RSS)', [[`sum by (instance) (process_resident_memory_bytes{${F}})`, '{{instance}}']], 'bytes');
  timeseries('Event loop lag p99', [[`max by (instance) (nodejs_eventloop_lag_p99_seconds{${F}})`, '{{instance}}']], 's');
  timeseries('Heap used', [[`sum by (instance) (nodejs_heap_size_used_bytes{${F}})`, '{{instance}}']], 'bytes');
  timeseries('Application instances', [[`count(up{job="oes-api"})`, 'api up'], [`count(process_start_time_seconds{${F}})`, 'reporting']]);
  timeseries('Application restarts (1h)', [[`changes(process_start_time_seconds{${F}}[1h])`, '{{instance}}']]);
  timeseries('Pod CPU (cAdvisor)', [[`sum by (pod) (rate(container_cpu_usage_seconds_total{namespace=~"$namespace",pod=~"$pod",container!=""}[5m]))`, '{{pod}}']]);
  timeseries('Pod memory (cAdvisor)', [[`sum by (pod) (container_memory_working_set_bytes{namespace=~"$namespace",pod=~"$pod",container!=""})`, '{{pod}}']], 'bytes');
  timeseries('Container restarts', [[`sum by (pod) (increase(kube_pod_container_status_restarts_total{namespace=~"$namespace",pod=~"$pod"}[1h]))`, '{{pod}}']]);
  timeseries('Replicas and autoscaling', [
    [`sum by (deployment) (kube_deployment_status_replicas_available{namespace=~"$namespace"})`, 'available {{deployment}}'],
    [`sum by (horizontalpodautoscaler) (kube_horizontalpodautoscaler_status_current_replicas{namespace=~"$namespace"})`, 'hpa current {{horizontalpodautoscaler}}'],
    [`sum by (horizontalpodautoscaler) (kube_horizontalpodautoscaler_status_desired_replicas{namespace=~"$namespace"})`, 'hpa desired {{horizontalpodautoscaler}}'],
  ]);
  timeseries('Node CPU utilization', [[`1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m]))`, '{{instance}}']], 'percentunit');
  timeseries('Node memory utilization', [[`1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes`, '{{instance}}']], 'percentunit');
  timeseries('Disk utilization', [[`1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay"}`, '{{instance}} {{mountpoint}}']], 'percentunit');
  timeseries('Network throughput', [
    [`sum by (instance) (rate(node_network_receive_bytes_total{device!~"lo|veth.*"}[5m]))`, 'rx {{instance}}'],
    [`sum by (instance) (rate(node_network_transmit_bytes_total{device!~"lo|veth.*"}[5m]))`, 'tx {{instance}}'],
  ], 'Bps');
  timeseries('Network errors', [[`sum by (instance) (rate(node_network_receive_errs_total[5m]) + rate(node_network_transmit_errs_total[5m]))`, '{{instance}}']], 'ops');
  timeseries('PostgreSQL / Redis / broker hosts (exporters)', [
    [`pg_stat_database_numbackends`, 'pg backends {{datname}}'],
    [`redis_cpu_user_seconds_total`, 'redis cpu'],
    [`aws_rds_cpuutilization_average`, 'rds cpu %'],
    [`aws_elasticache_cpuutilization_average`, 'elasticache cpu %'],
    [`aws_sqs_approximate_number_of_messages_visible_average`, 'sqs visible'],
  ]);
  dashboard('oes-infrastructure', 'OES / Infrastructure', 'CPU, memory, disk, network, pods and autoscaling (needs the exporters in the README).', infra);
}

// 6. Business metrics ---------------------------------------------------------------------------
{
  const perMin = (m, extra = '') => `sum(${rate(m, `${F}${extra}`, '5m')}) * 60`;
  stat('Logins per minute', perMin('auth_login_total'), 'short', 6);
  stat(
    'Login success rate',
    `100 * sum(${rate('auth_login_total', `${F},result="success"`)}) / sum(${rate('auth_login_total', F)})`,
    'percent',
    6,
  );
  stat(
    'Payment success rate',
    `100 * sum(${rate('payment_success_total', F)}) / sum(${rate('payment_attempt_total', F)})`,
    'percent',
    6,
  );
  stat(
    'Notification delivery rate',
    `100 * sum(${rate('notification_sent_total', `${F},result="sent"`)}) / sum(${rate('notification_sent_total', F)})`,
    'percent',
    6,
  );
  timeseries('Logins per minute', [
    [`sum by (result) (${rate('auth_login_total', F)}) * 60`, '{{result}}'],
    [`sum by (reason) (${rate('auth_failure_total', F)}) * 60`, 'failure: {{reason}}'],
  ]);
  timeseries('Registrations per minute', [[perMin('registration_total'), 'registrations']]);
  timeseries('Exam activity per minute', [
    [perMin('exam_start_total'), 'starts'],
    [perMin('exam_answer_save_total', ',result="success"'), 'answers saved'],
    [perMin('exam_submission_total'), 'submissions'],
  ]);
  timeseries('Qualification rate', [
    [`100 * sum(${rate('exam_qualification_total', `${F},result="qualified"`, '1h')}) / sum(${rate('exam_qualification_total', F, '1h')})`, 'qualified %'],
  ], 'percent');
  timeseries('Payments per minute', [
    [perMin('payment_attempt_total'), 'attempts'],
    [perMin('payment_success_total'), 'success'],
    [perMin('payment_failure_total'), 'failure'],
    [perMin('payment_pending_total'), 'pending'],
    [perMin('payment_refund_total'), 'refunds'],
  ]);
  timeseries('Payment success rate', [
    [`100 * sum(${rate('payment_success_total', F, '15m')}) / sum(${rate('payment_attempt_total', F, '15m')})`, 'success %'],
  ], 'percent');
  timeseries('Payment gateway latency p95', [
    [q(0.95, `sum by (le, provider) (rate(payment_gateway_duration_ms_bucket{${F}}[5m]))`), '{{provider}}'],
  ], 'ms');
  timeseries('Notifications per minute', [
    [`sum by (channel, result) (${rate('notification_sent_total', F)}) * 60`, '{{channel}} {{result}}'],
  ]);
  timeseries('Provider errors', [
    [`sum by (provider) (${rate('integration_request_total', `${F},outcome="error"`)})`, '{{provider}}'],
  ], 'ops');
  dashboard('oes-business-metrics', 'OES / Business Metrics', 'Aggregated logins, registrations, exams, payments and notifications. No individual student data.');
}

console.log(`Dashboards written to ${out}`);
