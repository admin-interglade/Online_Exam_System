# 0024. Message queue: transactional outbox, pluggable broker, job tables stay the record

- Status: Proposed (2026-12-12). The provider (PostgreSQL or SQS) and the concurrency values await
  infrastructure approval and an environment-level load test.
- Context: long-running and high-volume work (evaluation after 1,000 submissions in a minute,
  notification bursts, bulk uploads, report exports) must not block requests, must survive
  crashes and outages without loss, and must not take exam-time capacity.

## Context

Before this change each module had a PostgreSQL job table (status, attempts, failures) and every
API instance polled every table every 2 s, one job at a time per table. That was durable and
simple, but: work waited for the next poll, all workloads shared one loop per instance with no
priority or isolation, there was no standard message format, no dead-letter handling outside
evaluation, and no way to move to a managed broker.

## Decision

1. **The job tables stay the record of the work.** Status, attempts, business retries and failure
   states remain where they are, so no API contract and no module's rules change.
2. **Transactional outbox, filled by triggers.** A trigger on each job table
   (`queue_outbox_wake`) writes a `job.available` event into `outbox_events` in the same
   transaction that makes a row ready (or moves its retry time). No code path can queue work
   without its message. New producers can call `addOutboxEvent(trx, …)` instead.
3. **A relay publishes, after commit.** It claims due events with SKIP LOCKED, publishes them, and
   marks them PUBLISHED only after the broker accepted them. A broker outage delays processing,
   never requests.
4. **A `QueueBroker` port with two providers:** PostgreSQL (`queue_messages`, the default: no new
   infrastructure, durable, transactional) and AWS SQS (ADR 0004: AWS). Everything else (envelope,
   validation, retries, dead letters, metrics) is provider-independent.
5. **One consumer per queue, each with its own concurrency;** priority groups (high, normal, low)
   can run as separate deployments. A consumer runs the module's existing job when a message
   arrives; the job claims its rows itself, so delivery is at-least-once and processing is
   idempotent.
6. **Acknowledge after success; retry with a fixed backoff table (0 s, 5 s, 30 s, 2 min, 10 min);
   dead-letter permanent failures at once and transient ones after the attempts.** Dead letters
   live in PostgreSQL for every provider, with diagnostics, and are replayed or resolved through an
   audited operator API (`queues:read`, `queues:manage`, Organization Admin).
7. **A standard, versioned envelope** (`messageId`, `messageType`, `version`, `occurredAt`,
   `source`, `correlationId`, `idempotencyKey`, `organizationId`, `payload`), validated on publish
   and on consume; payloads carry identifiers only, and secret-looking keys are refused.
8. **Answers and proctoring events stay synchronous.** A saved answer must be durable before the
   response, and a proctoring threshold must be enforced in the event's transaction; a queue would
   weaken both for no measured gain.

## Consequences

- Work starts within about a second instead of up to the poll interval, and each queue has its own
  capacity; the 2 s polling of these tables becomes a 30 s recovery poll in consuming processes.
- Each queued job costs one outbox row and, with the PostgreSQL provider, one broker row: more
  database writes, small next to the jobs themselves.
- Two retry layers exist: the queue's (for a failing consumer) and the module's (for the business
  operation). They are documented apart.
- `QUEUE_WORKERS_ENABLED=false` returns to plain polling, a safe fallback.
- The SQS adapter is tested only against a fake client until SQS is provisioned.

## Alternatives considered

- **Replace the job tables with broker messages carrying the work.** Rejected: the status and
  history operators and users read would move out of PostgreSQL or be duplicated, and every module
  would be rewritten at once.
- **RabbitMQ or Kafka.** Not needed at this volume; either fits behind `QueueBroker` later.
- **Publish directly from services after commit.** Loses messages on a crash between commit and
  publish; the outbox exists to close that gap.
- **Asynchronous answer persistence.** See decision 8 and docs/message-queue.md.
