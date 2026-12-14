import { M } from './metric-names.js';

export type MetricType = 'counter' | 'gauge' | 'histogram';

export interface MetricDefinition {
  readonly name: string;
  readonly type: MetricType;
  readonly help: string;
  /** The only labels the metric accepts. Anything else is dropped (cardinality guard). */
  readonly labels: readonly string[];
  readonly buckets?: readonly number[];
}

/** Millisecond buckets for request-like work (5 ms to 10 s). */
export const MS_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000] as const;
/** Longer jobs (evaluation, reports, imports): 50 ms to 5 min. */
export const JOB_MS_BUCKETS = [50, 250, 1_000, 5_000, 15_000, 60_000, 300_000] as const;
/** Browser timings: 50 ms to 30 s. */
export const BROWSER_MS_BUCKETS = [50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000] as const;

const counter = (name: string, help: string, labels: readonly string[] = []): MetricDefinition => ({
  name,
  type: 'counter',
  help,
  labels,
});
const gauge = (name: string, help: string, labels: readonly string[] = []): MetricDefinition => ({
  name,
  type: 'gauge',
  help,
  labels,
});
const histogram = (
  name: string,
  help: string,
  labels: readonly string[] = [],
  buckets: readonly number[] = MS_BUCKETS,
): MetricDefinition => ({ name, type: 'histogram', help, labels, buckets });

/**
 * Every metric of docs/apm-tracing-metrics-api.md. Names and labels here are the contract for the
 * dashboards and alert rules in `ops/observability/`.
 */
export const METRIC_CATALOG: readonly MetricDefinition[] = [
  counter(M.httpRequests, 'HTTP requests by route template and status.', [
    'method',
    'route',
    'status',
  ]),
  counter(M.httpErrors, 'HTTP responses with a 4xx or 5xx status.', [
    'method',
    'route',
    'status_class',
  ]),
  histogram(M.httpDuration, 'HTTP request duration in milliseconds.', [
    'method',
    'route',
    'status_class',
  ]),
  gauge(M.httpActive, 'HTTP requests being handled right now.'),
  counter(M.httpTimeouts, 'HTTP requests that hit the server time limit.', ['method', 'route']),
  counter(M.validationFailure, 'Requests refused for an invalid body, query or path.', ['route']),
  counter(M.authorizationFailure, 'Requests refused with 401 or 403.', ['route', 'status']),

  counter(M.examStart, 'Exam attempts started.', ['level']),
  counter(M.examSubmission, 'Exam attempts submitted.', ['level', 'type']),
  counter(M.examAutoSubmission, 'Exam attempts submitted by the server (time up).', ['level']),
  counter(M.examResume, 'Exam attempts resumed.', ['level']),
  counter(M.examAnswerSave, 'Answer saves by result.', ['result']),
  counter(M.examAnswerSync, 'Offline answer synchronizations.', ['result']),
  counter(M.examAnswerSyncFailure, 'Answer synchronizations that failed.'),
  counter(M.examProctorEvent, 'Proctoring events received.', ['type']),
  counter(M.examSnapshotUpload, 'Proctoring snapshot uploads.', ['result']),
  counter(M.examSnapshotProcessing, 'Proctoring snapshot processing runs.', ['result']),
  histogram(M.examPaperFetchDuration, 'Question paper retrieval time in ms.'),
  histogram(M.examAnswerSaveDuration, 'Answer save time in ms.'),
  histogram(M.examAnswerSyncDuration, 'Answer synchronization time in ms.'),
  histogram(M.examProctorEventDuration, 'Proctoring event processing time in ms.'),
  histogram(M.examSnapshotProcessingDuration, 'Snapshot processing time in ms.'),
  histogram(M.examSubmissionDuration, 'Exam submission time in ms.'),
  histogram(M.examEvaluationDuration, 'Exam evaluation time in ms.', [], JOB_MS_BUCKETS),
  gauge(M.examActiveAttempts, 'Running, unexpired exam attempts (server state).', ['level']),
  gauge(M.examActiveStudents, 'Students with a running, unexpired exam attempt.'),
  counter(M.examSessionsInterrupted, 'Exam sessions interrupted (replaced or taken over).', [
    'reason',
  ]),
  counter(M.examNetworkDisconnect, 'Network disconnect events reported during exams.'),
  counter(M.examQualification, 'Evaluated attempts by qualification result.', ['result']),

  gauge(M.queueDepth, 'Messages in a queue by state.', ['queue', 'state']),
  gauge(M.queueOldestAge, 'Age of the oldest waiting message in seconds.', ['queue']),
  counter(M.queuePublished, 'Messages published.', ['queue']),
  counter(M.queueConsumed, 'Messages consumed by outcome.', ['queue', 'outcome']),
  histogram(M.queueProcessingDuration, 'Message handling time in ms.', ['queue'], JOB_MS_BUCKETS),
  counter(M.queueRetry, 'Messages retried.', ['queue']),
  counter(M.queueFailed, 'Messages moved to the dead-letter queue.', ['queue']),
  gauge(M.queueDeadLetterDepth, 'Open dead letters.', ['queue']),
  gauge(M.queueConsumers, 'Consumers running in this process.', ['queue']),

  counter(M.workerJobs, 'Background jobs by result.', ['worker', 'result']),
  histogram(M.workerJobDuration, 'Background job time in ms.', ['worker'], JOB_MS_BUCKETS),
  gauge(M.workerJobsActive, 'Background jobs running now.', ['worker']),
  gauge(M.workerHealth, '1 when the worker finished its last run without error.', ['worker']),

  histogram(M.dbQueryDuration, 'Database query time in ms.', ['operation']),
  counter(M.dbQueries, 'Database queries.', ['operation']),
  counter(M.dbSlowQueries, 'Queries slower than DATABASE_SLOW_QUERY_MS.', ['operation']),
  gauge(M.dbConnectionsActive, 'Pool connections in use.'),
  gauge(M.dbConnectionsIdle, 'Pool connections idle.'),
  gauge(M.dbPoolWaiting, 'Requests waiting for a pool connection.'),
  histogram(M.dbPoolWaitTime, 'Time spent waiting for a pool connection in ms.'),
  histogram(M.dbTransactionDuration, 'Transaction duration in ms.', ['outcome']),
  counter(M.dbLockWait, 'Queries that failed on a lock wait or timeout.'),
  counter(M.dbDeadlock, 'Deadlocks detected.'),
  counter(M.dbErrors, 'Database errors by class.', ['class']),

  counter(M.cacheHits, 'Cache hits.', ['category']),
  counter(M.cacheMisses, 'Cache misses.', ['category']),
  histogram(M.cacheOperationDuration, 'Cache command time in ms.', ['operation']),
  counter(M.cacheErrors, 'Cache command failures.', ['operation']),
  gauge(M.redisConnectedClients, 'Clients connected to Redis.'),
  gauge(M.redisMemoryUsed, 'Redis memory in bytes.'),
  gauge(M.redisUp, '1 when Redis answered the last probe.'),
  counter(M.redisEvictedKeys, 'Keys evicted by Redis.'),
  counter(M.redisExpiredKeys, 'Keys expired by Redis.'),

  counter(M.paymentAttempt, 'Payment attempts.', ['purpose']),
  counter(M.paymentSuccess, 'Successful payments.', ['purpose']),
  counter(M.paymentFailure, 'Failed payments.', ['purpose']),
  counter(M.paymentPending, 'Payments left pending.', ['purpose']),
  counter(M.paymentRefund, 'Refunds processed.', ['result']),
  histogram(M.paymentGatewayDuration, 'Payment gateway call time in ms.', ['provider']),
  counter(M.notificationSent, 'Notifications by channel and result.', ['channel', 'result']),
  counter(M.authLogin, 'Login attempts by result.', ['result']),
  counter(M.authFailure, 'Authentication or authorization failures.', ['reason']),
  counter(M.registration, 'Registrations completed.'),
  counter(M.integrationRequest, 'Outbound provider calls.', ['provider', 'outcome']),
  histogram(M.integrationDuration, 'Outbound provider call time in ms.', ['provider']),
  counter(M.telemetryExportFailures, 'Telemetry exports that failed.', ['signal']),
  counter(M.errorTrackingEvents, 'Errors sent to the error tracker.', ['level', 'component']),
  counter(M.errorTrackingDropped, 'Errors not sent to the error tracker.', ['reason']),

  histogram(
    M.frontendPageLoad,
    'Initial page load time in the browser.',
    ['route'],
    BROWSER_MS_BUCKETS,
  ),
  histogram(
    M.frontendRouteChange,
    'Route change time in the browser.',
    ['route'],
    BROWSER_MS_BUCKETS,
  ),
  histogram(
    M.frontendApiDuration,
    'API request time seen by the browser.',
    ['route', 'method', 'status'],
    BROWSER_MS_BUCKETS,
  ),
  counter(M.frontendApiError, 'API request failures seen by the browser.', [
    'route',
    'method',
    'status',
  ]),
  counter(M.frontendJsError, 'JavaScript errors in the browser.', ['operation']),
  histogram(
    M.frontendExamDuration,
    'Exam player operation time in the browser.',
    ['operation', 'level'],
    BROWSER_MS_BUCKETS,
  ),
  histogram(
    M.frontendWebVital,
    'Web vitals measured in the browser.',
    ['operation'],
    BROWSER_MS_BUCKETS,
  ),
  // Alerting and operations: thresholds, exam-window mode and maintenance as metrics, so rules
  // compare against configurable values (docs/alerting-operations-api.md).
  gauge(M.alertThreshold, 'Configured alert threshold (by alert, level and mode).', [
    'alert',
    'level',
    'mode',
  ]),
  gauge(M.alertForSeconds, 'Configured evaluation duration of an alert (by alert and mode).', [
    'alert',
    'mode',
  ]),
  gauge(M.examWindowActive, '1 while an exam window profile is on (preparing, active or grace).'),
  gauge(M.examWindowInfo, '1 for the current state of the exam-window monitoring.', ['state']),
  gauge(M.examWindowState, '1 for the current state of the exam-window monitoring.', ['state']),
  gauge(M.maintenanceActive, '1 while a maintenance window of the scope is running.', ['scope']),
  gauge(M.maintenanceStartsIn, 'Seconds until the next maintenance window of the scope.', [
    'scope',
  ]),
  counter(M.opsWebhookReceived, 'Alertmanager webhook deliveries by result.', ['result']),
  counter(M.opsReadinessFailed, 'Readiness checks that failed.', ['check']),
  gauge(M.opsAlertsActive, 'Unresolved alerts recorded by OES, by severity.', ['severity']),
  gauge(M.opsIncidentsOpen, 'Unresolved incidents recorded by OES, by severity.', ['severity']),
];

/** One value fed into a catalog metric by a legacy `oes_*` call. */
export interface AliasTarget {
  readonly name: string;
  readonly labels?: Readonly<Record<string, string>>;
  /** Multiplies the value (seconds to milliseconds). */
  readonly scale?: number;
}

type AliasMapper = (labels: Readonly<Record<string, string>>) => readonly AliasTarget[];

const pick = (labels: Readonly<Record<string, string>>, ...keys: string[]) =>
  Object.fromEntries(
    keys.flatMap((key) => {
      const value = labels[key];
      return value === undefined ? [] : [[key, value] as const];
    }),
  );

/**
 * The queue and cache code already records `oes_*` names through `MetricsRecorder` (they are
 * documented in docs/message-queue.md and docs/caching.md and stay as they are). Each of them is
 * also fed into the contract metric of the same meaning, so a dashboard needs only the contract
 * names.
 */
export const LEGACY_ALIASES: Readonly<Record<string, AliasMapper>> = {
  oes_queue_messages_published_total: (l) => [{ name: M.queuePublished, labels: pick(l, 'queue') }],
  oes_queue_messages_consumed_total: (l) => {
    const queue = pick(l, 'queue');
    const targets: AliasTarget[] = [
      { name: M.queueConsumed, labels: { ...queue, outcome: l.outcome ?? 'unknown' } },
    ];
    if (l.outcome === 'retried') targets.push({ name: M.queueRetry, labels: queue });
    if (l.outcome === 'dead_lettered') targets.push({ name: M.queueFailed, labels: queue });
    return targets;
  },
  oes_queue_processing_duration_seconds: (l) => [
    { name: M.queueProcessingDuration, labels: pick(l, 'queue'), scale: 1_000 },
  ],
  oes_queue_consumers: (l) => [
    { name: M.queueConsumers, labels: pick(l, 'queue') },
    { name: M.workerHealth, labels: { worker: l.queue ?? 'unknown' } },
  ],
  oes_queue_in_flight: (l) => [
    { name: M.workerJobsActive, labels: { worker: l.queue ?? 'unknown' } },
  ],
  oes_queue_depth: (l) => [{ name: M.queueDepth, labels: pick(l, 'queue', 'state') }],
  oes_queue_oldest_message_age_seconds: (l) => [
    { name: M.queueOldestAge, labels: pick(l, 'queue') },
  ],
  oes_queue_dead_letters_open: (l) => [{ name: M.queueDeadLetterDepth, labels: pick(l, 'queue') }],
  oes_cache_operations_total: (l) => {
    const category = pick(l, 'category');
    if (l.outcome === 'hit') return [{ name: M.cacheHits, labels: category }];
    if (l.outcome === 'miss') return [{ name: M.cacheMisses, labels: category }];
    return [];
  },
  oes_cache_command_duration_seconds: (l) => [
    { name: M.cacheOperationDuration, labels: pick(l, 'operation'), scale: 1_000 },
  ],
  oes_cache_failures_total: (l) => [{ name: M.cacheErrors, labels: pick(l, 'operation') }],
};
