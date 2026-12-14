import type { Direction, ProfileLevel, ProfileMode, Severity } from './operations.tables.js';

/**
 * The alert catalog's default thresholds (docs/alerting-operations-api.md, decision 2). They are
 * the starting values: an administrator changes them in `ops_alert_profiles` without a deployment,
 * and the application exposes the effective ones as `oes_alert_threshold`. The values are examples
 * to be confirmed with the business (the ticket gives a few: API p95 500/400 ms, disk 70/80/90 %,
 * certificates 30/14/7 days, submission failures 1 %).
 */
export type Triple = readonly [warning: number, high: number, critical: number];

export interface AlertDefinition {
  readonly key: string;
  readonly title: string;
  readonly category:
    | 'api'
    | 'exam'
    | 'queue'
    | 'payment'
    | 'database'
    | 'redis'
    | 'infrastructure'
    | 'certificate'
    | 'external';
  /** Severity of the `critical` level; `high` is one lower, `warning` two lower (never below P3). */
  readonly baseSeverity: Severity;
  /** Exam-related alerts rise one severity while an exam window is on. */
  readonly examRelated: boolean;
  readonly unit: string;
  readonly direction: Direction;
  readonly normal: Triple;
  readonly exam: Triple;
  readonly forSeconds: { readonly normal: number; readonly exam: number };
  readonly runbook: string;
}

const MIN = 60;

function def(
  key: string,
  title: string,
  category: AlertDefinition['category'],
  baseSeverity: Severity,
  examRelated: boolean,
  unit: string,
  normal: Triple,
  exam: Triple,
  runbook: string,
  options: { direction?: Direction; forNormal?: number; forExam?: number } = {},
): AlertDefinition {
  return {
    key,
    title,
    category,
    baseSeverity,
    examRelated,
    unit,
    direction: options.direction ?? 'above',
    normal,
    exam,
    forSeconds: { normal: options.forNormal ?? 5 * MIN, exam: options.forExam ?? 2 * MIN },
    runbook,
  };
}

export const ALERT_DEFINITIONS: readonly AlertDefinition[] = [
  // 5.1 Application and API
  def(
    'api_5xx_rate',
    'API 5xx error rate high',
    'api',
    'P0',
    false,
    '%',
    [1, 2, 5],
    [0.5, 1, 2],
    'exam-outage',
  ),
  def(
    'api_p95_latency',
    'API p95 latency high',
    'api',
    'P1',
    false,
    'ms',
    [500, 800, 1500],
    [400, 450, 500],
    'high-api-latency',
  ),
  def(
    'api_p99_latency',
    'API p99 latency high',
    'api',
    'P1',
    false,
    'ms',
    [1000, 1500, 3000],
    [800, 1000, 1500],
    'high-api-latency',
  ),
  def(
    'api_timeout_rate',
    'API request timeouts high',
    'api',
    'P1',
    false,
    '%',
    [0.5, 1, 2],
    [0.2, 0.5, 1],
    'high-api-latency',
  ),
  def(
    'auth_failure_spike',
    'Authentication failures spiking',
    'api',
    'P2',
    false,
    'per 5m',
    [50, 200, 1000],
    [50, 200, 500],
    'exam-outage',
    { forNormal: 10 * MIN },
  ),
  // 5.2 Exam operations
  def(
    'exam_start_failure_rate',
    'Exam start failures',
    'exam',
    'P0',
    true,
    '%',
    [1, 3, 5],
    [0.5, 1, 3],
    'exam-outage',
  ),
  def(
    'exam_paper_load_failure_rate',
    'Question paper loading failures',
    'exam',
    'P0',
    true,
    '%',
    [1, 3, 5],
    [0.5, 1, 3],
    'exam-outage',
  ),
  def(
    'exam_answer_save_failure_rate',
    'Answer-save failures',
    'exam',
    'P0',
    true,
    '%',
    [0.5, 1, 2],
    [0.2, 0.5, 1],
    'exam-outage',
  ),
  def(
    'exam_answer_sync_failure_rate',
    'Answer synchronization failures',
    'exam',
    'P1',
    true,
    '%',
    [1, 2, 5],
    [0.5, 1, 2],
    'exam-outage',
  ),
  def(
    'exam_submission_failure_rate',
    'Exam submission failures',
    'exam',
    'P0',
    true,
    '%',
    [1, 2, 5],
    [0.5, 1, 2],
    'exam-outage',
  ),
  def(
    'exam_auto_submission_failure_rate',
    'Automatic submission failures',
    'exam',
    'P0',
    true,
    '%',
    [1, 2, 5],
    [0.5, 1, 2],
    'exam-outage',
  ),
  def(
    'exam_resume_failure_rate',
    'Exam resume failures',
    'exam',
    'P1',
    true,
    '%',
    [2, 5, 10],
    [1, 3, 5],
    'exam-outage',
  ),
  def(
    'proctor_ingestion_failure_rate',
    'Proctor-event ingestion failures',
    'exam',
    'P1',
    true,
    '%',
    [2, 5, 10],
    [1, 3, 5],
    'proctor-ingestion-lag',
  ),
  def(
    'snapshot_processing_backlog',
    'Snapshot-processing backlog',
    'exam',
    'P1',
    true,
    'messages',
    [100, 500, 2000],
    [50, 200, 1000],
    'proctor-ingestion-lag',
  ),
  def(
    'evaluation_backlog',
    'Evaluation queue backlog',
    'exam',
    'P1',
    true,
    'messages',
    [200, 1000, 5000],
    [100, 500, 2000],
    'queue-backlog',
  ),
  def(
    'active_sessions_drop',
    'Active exam sessions dropped unexpectedly',
    'exam',
    'P0',
    true,
    '%',
    [30, 50, 70],
    [20, 40, 60],
    'exam-outage',
    { forNormal: 5 * MIN, forExam: 3 * MIN },
  ),
  // 5.3 Queues and workers (the rule is evaluated per queue)
  def(
    'queue_depth',
    'Queue depth high',
    'queue',
    'P1',
    false,
    'messages',
    [500, 1000, 5000],
    [200, 500, 2000],
    'queue-backlog',
  ),
  def(
    'queue_oldest_age',
    'Oldest queue message too old',
    'queue',
    'P1',
    false,
    'seconds',
    [60, 300, 900],
    [30, 120, 300],
    'queue-backlog',
  ),
  def(
    'queue_retry_rate',
    'Queue retry rate high',
    'queue',
    'P2',
    false,
    '%',
    [5, 15, 30],
    [3, 10, 20],
    'queue-backlog',
  ),
  def(
    'queue_dlq_depth',
    'Dead-letter queue growing',
    'queue',
    'P1',
    false,
    'messages',
    [1, 10, 50],
    [1, 5, 20],
    'queue-backlog',
  ),
  def(
    'queue_consumers',
    'Queue consumers unavailable',
    'queue',
    'P0',
    false,
    'consumers',
    [2, 1, 1],
    [2, 1, 1],
    'queue-backlog',
    { direction: 'below' },
  ),
  // 5.4 Payments
  def(
    'payment_failure_rate',
    'Payment failure rate high',
    'payment',
    'P1',
    false,
    '%',
    [10, 20, 40],
    [10, 20, 40],
    'payment-gateway-failure',
  ),
  def(
    'payment_pending_count',
    'Pending payments piling up',
    'payment',
    'P2',
    false,
    'payments',
    [50, 200, 500],
    [50, 200, 500],
    'payment-gateway-failure',
  ),
  def(
    'payment_refund_failure_rate',
    'Refund failures',
    'payment',
    'P2',
    false,
    '%',
    [5, 15, 30],
    [5, 15, 30],
    'payment-gateway-failure',
  ),
  def(
    'payment_gateway_latency',
    'Payment gateway latency high',
    'payment',
    'P2',
    false,
    'ms',
    [1500, 3000, 6000],
    [1500, 3000, 6000],
    'payment-gateway-failure',
  ),
  def(
    'payment_webhook_failure_rate',
    'Payment webhook processing failures',
    'payment',
    'P1',
    false,
    '%',
    [2, 10, 25],
    [2, 10, 25],
    'payment-gateway-failure',
  ),
  // 5.5 Database
  def(
    'db_pool_utilization',
    'Database connection pool saturated',
    'database',
    'P0',
    false,
    '%',
    [70, 85, 95],
    [60, 80, 90],
    'database-failure',
  ),
  def(
    'db_connection_wait',
    'Database connection wait time high',
    'database',
    'P1',
    false,
    'ms',
    [50, 200, 1000],
    [25, 100, 500],
    'database-failure',
  ),
  def(
    'db_slow_queries',
    'Slow database queries',
    'database',
    'P2',
    false,
    'per 5m',
    [10, 50, 200],
    [5, 25, 100],
    'database-failure',
  ),
  def(
    'db_lock_waits',
    'Database lock waits',
    'database',
    'P1',
    false,
    'per 5m',
    [5, 20, 100],
    [2, 10, 50],
    'database-failure',
  ),
  def(
    'db_deadlocks',
    'Database deadlocks',
    'database',
    'P1',
    false,
    'per 15m',
    [1, 3, 10],
    [1, 2, 5],
    'database-failure',
  ),
  def(
    'db_cpu_percent',
    'Database CPU high',
    'database',
    'P1',
    false,
    '%',
    [70, 85, 95],
    [60, 80, 90],
    'database-failure',
  ),
  def(
    'db_memory_percent',
    'Database memory high',
    'database',
    'P1',
    false,
    '%',
    [75, 85, 95],
    [70, 80, 90],
    'database-failure',
  ),
  def(
    'db_storage_percent',
    'Database storage high',
    'database',
    'P1',
    false,
    '%',
    [70, 80, 90],
    [70, 80, 90],
    'database-failure',
    { forNormal: 15 * MIN },
  ),
  def(
    'db_replication_lag',
    'Database replication lag',
    'database',
    'P1',
    false,
    'seconds',
    [5, 30, 120],
    [3, 15, 60],
    'database-failure',
  ),
  // Redis
  def(
    'redis_memory_percent',
    'Redis memory high',
    'redis',
    'P1',
    false,
    '%',
    [75, 85, 95],
    [70, 80, 90],
    'redis-failure',
  ),
  def(
    'redis_hit_rate',
    'Cache hit rate degraded',
    'redis',
    'P2',
    false,
    '%',
    [90, 80, 60],
    [92, 85, 70],
    'redis-failure',
    { direction: 'below', forNormal: 10 * MIN },
  ),
  def(
    'redis_evictions',
    'Redis evicting keys',
    'redis',
    'P1',
    false,
    'per 5m',
    [1, 100, 1000],
    [1, 50, 500],
    'redis-failure',
  ),
  def(
    'redis_latency_p95',
    'Cache latency high',
    'redis',
    'P2',
    false,
    'ms',
    [20, 50, 100],
    [15, 30, 60],
    'redis-failure',
  ),
  def(
    'redis_connection_failures',
    'Redis connection failures',
    'redis',
    'P1',
    false,
    'per 5m',
    [1, 10, 50],
    [1, 5, 20],
    'redis-failure',
  ),
  // 5.6 Infrastructure
  def(
    'cpu_percent',
    'CPU utilization high',
    'infrastructure',
    'P1',
    false,
    '%',
    [70, 85, 95],
    [65, 80, 90],
    'high-api-latency',
  ),
  def(
    'memory_percent',
    'Memory utilization high',
    'infrastructure',
    'P1',
    false,
    '%',
    [75, 85, 95],
    [70, 80, 90],
    'high-api-latency',
  ),
  def(
    'disk_percent',
    'Disk utilization high',
    'infrastructure',
    'P1',
    false,
    '%',
    [70, 80, 90],
    [70, 80, 90],
    'high-api-latency',
    { forNormal: 15 * MIN },
  ),
  def(
    'network_error_rate',
    'Network errors high',
    'infrastructure',
    'P2',
    false,
    'per s',
    [1, 10, 100],
    [1, 5, 50],
    'high-api-latency',
  ),
  def(
    'container_restarts',
    'Application restarts',
    'infrastructure',
    'P1',
    false,
    'per 15m',
    [1, 3, 5],
    [1, 2, 3],
    'exam-outage',
    { forNormal: 60, forExam: 0 },
  ),
  def(
    'oom_kills',
    'Container out-of-memory kills',
    'infrastructure',
    'P1',
    false,
    'per 15m',
    [1, 1, 2],
    [1, 1, 1],
    'exam-outage',
    { forNormal: 0, forExam: 0 },
  ),
  // 5.7 Certificates
  def(
    'certificate_days_remaining',
    'TLS certificate expiring',
    'certificate',
    'P1',
    false,
    'days',
    [30, 14, 7],
    [30, 14, 7],
    'certificate-expiry',
    { direction: 'below', forNormal: 3600, forExam: 3600 },
  ),
  // 5.8 External services
  def(
    'external_error_rate',
    'External service error rate high',
    'external',
    'P2',
    false,
    '%',
    [5, 15, 30],
    [5, 10, 20],
    'payment-gateway-failure',
  ),
  def(
    'external_latency',
    'External service latency high',
    'external',
    'P2',
    false,
    'ms',
    [1500, 3000, 6000],
    [1000, 2000, 4000],
    'payment-gateway-failure',
  ),
  def(
    'storage_growth',
    'Object storage growth',
    'external',
    'P3',
    false,
    '%',
    [70, 85, 95],
    [70, 85, 95],
    'high-api-latency',
    { forNormal: 3600 },
  ),
];

/** The runbook files in docs/runbooks (an alert's `runbook` is one of these names). */
export const RUNBOOKS = [
  'exam-outage',
  'payment-gateway-failure',
  'bulk-upload-stuck',
  'proctor-ingestion-lag',
  'database-failure',
  'redis-failure',
  'queue-backlog',
  'high-api-latency',
  'certificate-expiry',
] as const;

export const ALERT_DEFINITION_KEYS: readonly string[] = ALERT_DEFINITIONS.map((item) => item.key);

export function definitionOf(key: string): AlertDefinition | undefined {
  return ALERT_DEFINITIONS.find((item) => item.key === key);
}

const LEVELS: readonly ProfileLevel[] = ['warning', 'high', 'critical'];

/** Severity of a level: the base severity for `critical`, one lower for `high`, two for `warning`. */
export function severityFor(base: Severity, level: ProfileLevel): Severity {
  const order: readonly Severity[] = ['P0', 'P1', 'P2', 'P3'];
  const drop = level === 'critical' ? 0 : level === 'high' ? 1 : 2;
  return order[Math.min(order.indexOf(base) + drop, order.length - 1)] ?? 'P3';
}

export interface DefaultProfileRow {
  readonly alertKey: string;
  readonly mode: ProfileMode;
  readonly level: ProfileLevel;
  readonly threshold: number;
  readonly direction: Direction;
  readonly forSeconds: number;
  readonly severity: Severity;
  readonly unit: string;
}

/** Every default row: each definition in both modes and all three levels. */
export function defaultProfileRows(): DefaultProfileRow[] {
  return ALERT_DEFINITIONS.flatMap((definition) =>
    (['normal', 'exam'] as const).flatMap((mode) =>
      LEVELS.map((level, index) => ({
        alertKey: definition.key,
        mode,
        level,
        threshold: definition[mode][index] ?? 0,
        direction: definition.direction,
        forSeconds: definition.forSeconds[mode],
        severity: severityFor(definition.baseSeverity, level),
        unit: definition.unit,
      })),
    ),
  );
}
