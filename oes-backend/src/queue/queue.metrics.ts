/**
 * Metric names of the message queue (docs/message-queue.md "Monitoring and alerts"). Recorded
 * through `MetricsRecorder`, so they reach whichever backend is wired into `server.ts`.
 */
export const QUEUE_METRICS = {
  /** counter {queue, type}: messages the broker accepted. */
  published: 'oes_queue_messages_published_total',
  /** counter {queue}: publish calls that failed (the outbox retries them). */
  publishFailures: 'oes_queue_publish_failures_total',
  /** counter {queue, type, outcome: acked | retried | dead_lettered}. */
  consumed: 'oes_queue_messages_consumed_total',
  /** histogram seconds {queue, type, outcome}: handler time. */
  processing: 'oes_queue_processing_duration_seconds',
  /** histogram seconds {queue, type}: from occurredAt to acknowledgement. */
  endToEnd: 'oes_queue_end_to_end_seconds',
  /** counter {queue, stage: receive | ack | retry | extend | dead_letter}: broker call failures. */
  consumerErrors: 'oes_queue_consumer_errors_total',
  /** gauge {queue}: messages being handled by this process. */
  inFlight: 'oes_queue_in_flight',
  /** gauge {queue}: consumers running in this process (0 or 1). */
  consumers: 'oes_queue_consumers',
  /** gauge {queue, state: ready | in_flight | delayed}. */
  depth: 'oes_queue_depth',
  /** gauge seconds {queue}: oldest unacknowledged message (postgres provider only). */
  oldestAge: 'oes_queue_oldest_message_age_seconds',
  /** gauge {queue}: OPEN dead letters. */
  deadLetters: 'oes_queue_dead_letters_open',
  /** gauge seconds {queue}: oldest OPEN dead letter. */
  deadLetterAge: 'oes_queue_dead_letter_oldest_age_seconds',
  /** gauge: outbox events not yet published, and the age of the oldest due one. */
  outboxPending: 'oes_outbox_pending',
  outboxAge: 'oes_outbox_oldest_age_seconds',
  /** counter {state: depth | age | dead_letters | outbox}: alert evaluations that fired. */
  alerts: 'oes_queue_alerts_total',
} as const;
