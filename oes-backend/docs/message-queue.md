# Message queue

How the backend runs work that must not block a request: exam evaluation, notifications, bulk
student uploads and report exports. Decision record: [ADR 0024](adr/0024-message-queue.md).
Code: `src/queue/` (infrastructure) and `src/modules/queue-operations/` (operator API).

## In short

- **PostgreSQL stays the record of the work.** Each workload already had a job table holding its
  status, attempts and failures (`exam_evaluation_jobs`, `email_notifications`, …). That does not
  change, and neither does any API contract.
- **A transactional outbox makes the message reliable.** A trigger on each job table writes a
  `job.available` event into `outbox_events` in the same transaction that queues the job. A
  committed job always gets its message; a rolled back one never does.
- **A relay publishes, consumers process.** The outbox relay publishes events to the broker and
  marks them published only after the broker accepted them. Each queue has its own consumer, with
  its own concurrency, that runs the module's job as soon as a message arrives.
- **Two providers.** `QUEUE_PROVIDER=postgres` (default: the database itself) or `sqs` (AWS SQS).
  The choice is configuration; the code above the broker is the same.
- **Nothing is dropped silently.** A message is acknowledged only after its handler succeeded.
  Failures are retried with backoff; a message that cannot succeed goes to a dead-letter queue
  stored in PostgreSQL, where an Organization Admin can replay or resolve it (audited).
- **Requests never wait for the broker.** They only write PostgreSQL rows. A broker outage delays
  processing; it does not fail requests or lose work.

## What is queued, and what is not

| Workload (story queue)                    | Queue             | Priority | How                                                                                        |
| ----------------------------------------- | ----------------- | -------- | ------------------------------------------------------------------------------------------ |
| Exam evaluation (`exam.evaluation`)       | `exam.evaluation` | high     | Submit queues an `exam_evaluation_jobs` row; the trigger writes the outbox event           |
| Email, SMS, WhatsApp (`notifications`)    | `notifications`   | normal   | `EmailNotificationQueue` / `MessageNotificationQueue` rows; retries move `next_attempt_at` |
| Bulk student uploads (`bulk.uploads`)     | `bulk.uploads`    | normal   | The confirmed upload turns `QUEUED`                                                        |
| Report exports (`reports`)                | `reports`         | low      | School results, financial and school-performance export rows                               |
| Answer saves (`exam.answers`)             | none              | –        | **Synchronous by decision**, see below                                                     |
| Proctoring events (`exam.proctor-events`) | none              | –        | **Synchronous by decision**, see below                                                     |
| Snapshots (`exam.snapshots`)              | none              | –        | No snapshot upload exists yet                                                              |
| Certificates (`certificates`)             | none              | –        | No certificate feature exists yet                                                          |

**Answers stay synchronous.** `PUT /api/v1/student/exam-attempts/:attemptId/answers/:questionId`
writes the answer to PostgreSQL (one upsert with the version check) before it responds, so a 200
is proof that the answer is durable. Putting a queue in between would add an "accepted, not yet
persisted" state that the frontend would have to show, and submission would have to wait for
unprocessed answer messages: exactly the risks the story's critical requirement describes. At
1,000 students saving every few seconds the write rate is in the low hundreds per second, which
PostgreSQL handles directly. Revisit only if measured load shows answer writes as the bottleneck
(the OES-111 database work comes first).

**Proctoring events stay synchronous.** Recording an event takes the attempt lock, deduplicates
network events, counts violations on the server, and can force-submit the attempt in the same
transaction. Making it asynchronous would let a student keep working past the configured
threshold. The write is one row per event, capped per attempt.

**Certificates and snapshots** get queues when the features exist: add the name to
`QUEUE_NAMES` / `QUEUE_CATALOG` and bind the job (see "Adding a workload").

## Flow

```
request ─▶ service transaction ─┬─▶ job row (QUEUED)               PostgreSQL
                                └─▶ outbox_events row (trigger)    (same transaction)
                                         │
                outbox relay (every process with jobs enabled, SKIP LOCKED)
                                         │ publish; mark PUBLISHED after the broker accepted it
                                         ▼
                        broker: queue_messages (postgres) or SQS
                                         │ receive (visibility = ack timeout)
                                         ▼
       queue consumer (one per queue, own concurrency) ─▶ module job runOnce() until no work
                                         │
              success: ack │ transient failure: retry after backoff │ permanent or exhausted:
                                              dead letter (queue_dead_letters) + ack
```

The module job claims its own rows with `FOR UPDATE SKIP LOCKED` and keeps its own retries and
failure states. A duplicate, late or replayed message therefore only causes an empty run. While a
process consumes a queue, its jobs are also polled every `QUEUE_RECOVERY_POLL_INTERVAL_MS`
(30 s), which picks up work whose retry time came or whose message was lost: the queue is the fast
path, not the only one.

## Message structure

Every message is this envelope (`queueEnvelopeSchema` in `src/queue/queue.types.ts`):

| Field            | Meaning                                                                       |
| ---------------- | ----------------------------------------------------------------------------- |
| `messageId`      | UUID. For outbox events, the event id (a re-publish keeps it)                 |
| `messageType`    | Dotted lowercase, e.g. `job.available`                                        |
| `version`        | Integer; the consumer refuses a version it does not know                      |
| `occurredAt`     | ISO 8601, when the business event happened                                    |
| `source`         | Producer, e.g. `db-trigger:exam_evaluation_jobs`                              |
| `correlationId`  | Traces the message across services; the message id when the producer has none |
| `idempotencyKey` | One per business event (`<table>:<id>:<transaction id>` for wake-ups)         |
| `organizationId` | Tenant, or null; used to show dead letters only to their organization         |
| `payload`        | Validated against the schema registered for the type and version              |

Registered types (`MESSAGE_TYPES` in `src/queue/queue.messages.ts`):

- `job.available` v1: `{ source: <job table>, jobId: <row id> }`.
- `queue.probe` v1: used by the infrastructure tests and the load test only.

Payloads carry identifiers, never content. The publisher refuses keys that look like secrets
(password, token, secret, OTP, CVV, card number, authorization, cookie), at any depth. A new
version of a type is registered next to the old one before anything publishes it, so a rolling
deployment never meets a version it cannot read.

## Queues

| Queue             | Dead-letter queue     | Priority | Default concurrency (env)            | Ack timeout | Jobs                                                                              |
| ----------------- | --------------------- | -------- | ------------------------------------ | ----------- | --------------------------------------------------------------------------------- |
| `exam.evaluation` | `exam.evaluation.dlq` | high     | 2 (`QUEUE_EVALUATION_CONCURRENCY`)   | 120 s       | `exam-evaluation-worker` (each run claims up to 25 jobs, 4 in parallel)           |
| `notifications`   | `notifications.dlq`   | normal   | 3 (`QUEUE_NOTIFICATION_CONCURRENCY`) | 60 s        | `email-notification-delivery`, `message-notification-delivery`                    |
| `bulk.uploads`    | `bulk.uploads.dlq`    | normal   | 1 (`QUEUE_BULK_UPLOAD_CONCURRENCY`)  | 300 s       | `bulk-student-uploads`                                                            |
| `reports`         | `reports.dlq`         | low      | 1 (`QUEUE_REPORT_CONCURRENCY`)       | 300 s       | `school-report-exports`, `financial-report-exports`, `school-performance-exports` |

The defaults are sized for the default database pool (`DATABASE_POOL_MAX=10`): each handler holds
a connection while it runs, and the evaluation worker uses up to 4 per run. The story's example
values (20 answer, 20 proctor, 10 evaluation, 10 notification, 3 report) assume a larger pool;
raise both together. A process logs a warning at startup when its consumers could take most of the
pool.

Every setting can be overridden per queue with `QUEUE_OVERRIDES` (JSON):

```
QUEUE_OVERRIDES={"reports":{"concurrency":2,"ackTimeoutSeconds":900,"maxAttempts":3,"retryDelaysSeconds":[0,60,300],"alertAgeSeconds":900}}
```

The ack timeout is how long a received message stays invisible to other consumers. The consumer
extends it every half timeout while the handler runs, so it bounds how quickly a crashed worker's
message is redelivered, not how long a job may take.

## Retries and dead letters

| Attempt | Delay before it |
| ------- | --------------- |
| 1       | immediate       |
| 2       | 5 s             |
| 3       | 30 s            |
| 4       | 2 min           |
| 5       | 10 min          |

- `QUEUE_MAX_RETRIES` (5) is the number of deliveries in total, the first included, matching the
  rows above. `QUEUE_RETRY_BACKOFF_ENABLED=false` makes retries immediate.
- **Permanent failures are never retried:** an invalid envelope, an unknown type or version, an
  invalid payload, or a handler's `PermanentMessageError`. They go to the dead-letter queue on the
  first delivery.
- **Everything else is treated as transient** (timeouts, dropped connections, an unavailable
  database or provider) and retried until the attempts are used up, then dead-lettered with reason
  `RETRIES_EXHAUSTED`.
- The workloads' own business retries are unchanged and separate: a failed email is retried by
  the email module (and its new `next_attempt_at` wakes the queue again); evaluation keeps its
  `RETRYING` / `FAILED` states and the existing "retry failed" endpoint.

A dead letter (`queue_dead_letters`) keeps the queue, message id, type and version, organization,
correlation id, idempotency key, the message as received, the reason, error code and message, the
delivery count, and when the message was enqueued, first received and dead-lettered. It is stored
in PostgreSQL whatever the provider. A message whose dead letter cannot be written (the database
is down) is not acknowledged: the broker delivers it again later.

### Operator API (`/api/v1/admin/queues`)

Organization Admins only. `queues:read` to look, `queues:manage` to act.

| Endpoint                                       | What it does                                                                                                                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                                        | Every queue: depth (ready, in flight, delayed), oldest message age, open dead letters, alerts; the outbox backlog                                                                                         |
| `GET /dead-letters?queue&status&page&pageSize` | The organization's dead letters (OPEN by default), newest first                                                                                                                                           |
| `GET /dead-letters/:id`                        | Diagnostics, the original message, and `allowedActions`                                                                                                                                                   |
| `POST /dead-letters/:id/replay` `{reason}`     | Publishes the message again: new message id, same idempotency key and correlation id. Once only (409 after); 422 when the message is not a valid supported message; audited `queues.dead-letter.replayed` |
| `POST /dead-letters/:id/resolve` `{reason}`    | Closes it without replaying (fixed another way, or not needed). Audited `queues.dead-letter.resolved`                                                                                                     |

Queue depth is platform-wide (it contains no tenant data). Dead letters are shown only to the
organization in the message; another organization's id is a 404. A dead letter without an
organization is visible only in the database. Replay works for job wake-ups because the job table
decides what to do: replaying a wake-up for work that is already done is a no-op.

There is no frontend screen for this API yet.

## Idempotency

- Wake-up consumers are idempotent by construction: they claim rows by status, so a duplicate
  delivery finds nothing to do.
- `processOnce(db, { consumer, idempotencyKey, messageId }, work)` is for a future consumer whose
  effect is not idempotent on its own: it writes a `queue_processed_messages` record and runs the
  work in one transaction, so both commit or neither does, and a duplicate is skipped.
- Business-level keys remain in place: one evaluation job per attempt and answer key version, one
  email per `idempotency_key`, one evaluation per attempt and version.

## Worker deployments and workload isolation

Every queue has its own consumer and concurrency, so a backlog in one queue never takes the slots
of another. For isolation of the database and CPU as well, run separate deployments of the same
image with different settings:

| Deployment        | Settings                                                                |
| ----------------- | ----------------------------------------------------------------------- |
| API (HTTP only)   | `JOBS_ENABLED=false`                                                    |
| Exam worker       | `QUEUE_WORKER_QUEUES=high` (exam evaluation), scaled for exam windows   |
| Background worker | `QUEUE_WORKER_QUEUES=normal,low` (notifications, bulk uploads, reports) |

What a process runs (`planBackgroundWork` in `src/queue/queue.workers.ts`):

- `JOBS_ENABLED=false`: nothing in the background.
- A job bound to a queue the process consumes: a consumer for the queue plus a slow recovery poll.
  A job bound to a queue it does not consume: nothing (another deployment owns it).
- `QUEUE_WORKERS_ENABLED=false`: every job is polled as before the queue existed
  (`JOBS_POLL_INTERVAL_MS`), the fallback if the queue path misbehaves.
- Jobs not bound to a queue (payment checks, reminders, the evaluation sweep, pre-warming, …):
  polled as before.
- The outbox relay (`QUEUE_OUTBOX_RELAY_ENABLED`) and the queue monitor.

**Database connections.** Total connections = instances × `DATABASE_POOL_MAX`, for API and worker
deployments together, must stay below the database's `max_connections` minus a reserve for
migrations and operators. Example: 4 API instances × 10 + 2 exam workers × 15 + 1 background
worker × 10 = 80. Check that against the instance class's `max_connections` (RDS derives it from
memory), or put RDS Proxy in front. The final numbers belong to the OES-111 capacity work.

**Graceful shutdown.** On SIGTERM the server stops accepting requests, then every consumer stops
receiving and finishes the messages in hand, pollers finish their current run, and only then do
the broker client and the database pool close. A process killed harder leaves its messages
invisible until the ack timeout, after which another worker receives them.

## Choosing the provider

|                      | PostgreSQL (`postgres`, default)                 | AWS SQS (`sqs`)                                              |
| -------------------- | ------------------------------------------------ | ------------------------------------------------------------ |
| Operations           | Nothing new to run                               | A managed service per environment                            |
| Durability           | Same as the business data                        | SQS-managed, multi-AZ                                        |
| Load on the database | One insert, one claim and one delete per message | None for the broker itself                                   |
| Oldest message age   | Exact, from the table                            | CloudWatch only (`ApproximateAgeOfOldestMessage`)            |
| Tested here          | Yes, against PostgreSQL 17                       | Only against a fake client: **not yet run against real SQS** |

The default is PostgreSQL because it adds no infrastructure and the job volume (thousands per exam
window, not millions) is small for it. Choose SQS when measured load shows the queue tables
competing with exam traffic, or when workers move to separately scaled services. RabbitMQ or Kafka
would be another `QueueBroker` implementation; nothing above the broker changes.

### Provisioning SQS

1. One **standard** queue per catalog entry, named `<QUEUE_PREFIX>-<queue with dots as dashes>`:
   `oes-prod-exam-evaluation`, `oes-prod-notifications`, `oes-prod-bulk-uploads`,
   `oes-prod-reports` (and `oes-staging-…`).
2. A **redrive policy** on each to a `<name>-dlq` queue with `maxReceiveCount` above
   `QUEUE_MAX_RETRIES` (for example 10). The consumer records dead letters in PostgreSQL itself;
   the SQS DLQ only catches a message whose consumer kept crashing before it could, and must be
   alarmed on (any message is an incident).
3. Visibility timeout and retention: leave the defaults (the consumer sets visibility per
   receive); message retention 4 days or more.
4. **Encryption:** SSE-SQS (or SSE-KMS); TLS in transit is always on with the SDK.
5. **Access:** no credentials in variables. The task role gets `sqs:SendMessage`,
   `ReceiveMessage`, `DeleteMessage`, `ChangeMessageVisibility` and `GetQueueAttributes` on
   `arn:aws:sqs:<region>:<account>:<QUEUE_PREFIX>-*` only. A VPC endpoint for SQS keeps the
   traffic private.
6. Set `QUEUE_PROVIDER=sqs`, `QUEUE_URL=https://sqs.<region>.amazonaws.com/<account-id>/`.

## Failure handling

| Failure                            | What happens                                                                                                                                                                                                                                                                 |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Broker unavailable                 | Requests are unaffected. Outbox events stay PENDING and are retried with backoff (up to 60 s apart); the outbox age alert fires. The recovery poll keeps jobs moving every 30 s meanwhile; `QUEUE_WORKERS_ENABLED=false` returns to the old 2 s polling if the outage lasts. |
| Worker crash                       | Its messages reappear after the ack timeout and are delivered again; the job rows it held are reclaimed by each module's stale-lock rule.                                                                                                                                    |
| Database failure during processing | The handler fails, the message is retried with backoff, and dead-lettered once the attempts are used up. The job itself stays QUEUED for the recovery poll.                                                                                                                  |
| Duplicate delivery                 | The job claim finds nothing (or `processOnce` skips it).                                                                                                                                                                                                                     |
| Delayed processing                 | The age and backlog alerts fire. Nothing expires in the queue.                                                                                                                                                                                                               |
| Poison message                     | Dead-lettered on the first delivery (permanent) or after the attempts (transient), never redelivered forever.                                                                                                                                                                |
| Dead-letter growth                 | The dead-letter alert fires at `QUEUE_ALERT_DLQ_THRESHOLD` (1) open dead letters per queue.                                                                                                                                                                                  |
| Outbox publish failure             | Same as broker unavailable; a crash between publish and mark re-publishes the same message id (stored once with `postgres`, deduplicated by consumers with SQS).                                                                                                             |
| Dead letter cannot be written      | The message is not acknowledged and comes back after the ack timeout.                                                                                                                                                                                                        |

## Monitoring and alerts

Metrics go through `MetricsRecorder` (`src/queue/queue.metrics.ts`). **No metrics backend is wired
yet** (`NoopMetricsRecorder`), so until one is, the alerts below exist only as `queue alert` log
lines (warn) and the operator API.

| Metric                                                                    | Type      | Labels                                                          |
| ------------------------------------------------------------------------- | --------- | --------------------------------------------------------------- |
| `oes_queue_messages_published_total`                                      | counter   | queue, type                                                     |
| `oes_queue_publish_failures_total`                                        | counter   | queue                                                           |
| `oes_queue_messages_consumed_total`                                       | counter   | queue, type, outcome (acked, retried, dead_lettered, abandoned) |
| `oes_queue_processing_duration_seconds`                                   | histogram | queue, type, outcome                                            |
| `oes_queue_end_to_end_seconds`                                            | histogram | queue, type (event → acknowledgement)                           |
| `oes_queue_consumer_errors_total`                                         | counter   | queue, stage (receive, ack, retry, extend, dead_letter)         |
| `oes_queue_in_flight`, `oes_queue_consumers`                              | gauge     | queue                                                           |
| `oes_queue_depth`                                                         | gauge     | queue, state (ready, in_flight, delayed)                        |
| `oes_queue_oldest_message_age_seconds`                                    | gauge     | queue (postgres only)                                           |
| `oes_queue_dead_letters_open`, `oes_queue_dead_letter_oldest_age_seconds` | gauge     | queue                                                           |
| `oes_outbox_pending`, `oes_outbox_oldest_age_seconds`                     | gauge     | –                                                               |
| `oes_queue_alerts_total`                                                  | counter   | queue, alert                                                    |

The queue monitor samples these every `QUEUE_MONITOR_INTERVAL_MS` (30 s) in every worker process
and logs `queue alert` with `alert` set to:

| Alert                | Fires when                                                               | Default threshold                     |
| -------------------- | ------------------------------------------------------------------------ | ------------------------------------- |
| `BACKLOG`            | ready + delayed messages ≥ threshold                                     | `QUEUE_ALERT_DEPTH_THRESHOLD` = 1,000 |
| `MESSAGE_AGE`        | the oldest unacknowledged message is older than the threshold (postgres) | `QUEUE_ALERT_AGE_SECONDS` = 60        |
| `DEAD_LETTERS`       | open dead letters ≥ threshold                                            | `QUEUE_ALERT_DLQ_THRESHOLD` = 1       |
| `BROKER_UNAVAILABLE` | the broker did not answer                                                | –                                     |
| `OUTBOX_AGE`         | the oldest due outbox event is older than `QUEUE_ALERT_AGE_SECONDS`      | 60 s                                  |

Per-queue thresholds go in `QUEUE_OVERRIDES` (`alertDepth`, `alertAgeSeconds`,
`alertDeadLetters`); the reports queue, for example, can tolerate minutes. Alerts to configure once
a backend exists: sustained backlog or age (5 minutes), any dead letter, consumer count 0 for a
queue during an exam window, retry rate (`retried` / all) above 10 %, publish failures above 0 for
5 minutes. Every worker process evaluates the same global numbers, so alert rules should
de-duplicate by queue.

## Retention

Purged by the queue monitor: published outbox events after 7 days, processed-message records
after 14 days, replayed or resolved dead letters after 90 days. OPEN dead letters are never
deleted. The queue is never business storage: every business record stays in its own table.

## Security

- Credentials: none for `postgres`; the IAM task role for SQS. `QUEUE_URL` holds no secret.
  Staging and production require `https://`.
- Messages carry identifiers and the organization, never content, secrets or card data (checked
  on publish), and every consumed message is validated before a handler sees it.
- Dead-letter access needs `queues:read`; replay and resolve need `queues:manage`, are limited to
  the caller's organization, carry a reason and are audited.
- The broker is reached only from the backend; the frontend never sees it.

## Load testing

`npm run queue:load-test` (with `DATABASE_URL` set explicitly; it never reads `.env` and refuses a
non-local database unless `LOAD_TEST_ALLOW_REMOTE=true`) runs the outbox relay, the PostgreSQL
broker and consumers in one process with probe messages whose handler writes one processed-message
record:

1. **Exam burst:** 1,000 evaluation events written at once (1,000 students submitting together).
2. **Isolation:** the same burst while 300 slow report jobs (200 ms each) are queued.

Result on a developer laptop (Apple Silicon, local PostgreSQL 17, pool 20, evaluation concurrency
4), 2026-12-12:

| Scenario                       | Messages | Time   | Throughput | End-to-end p50 / p95 / p99 |
| ------------------------------ | -------- | ------ | ---------- | -------------------------- |
| Exam burst                     | 1,000    | 0.69 s | 1,441/s    | 507 / 615 / 626 ms         |
| Exam burst during report flood | 1,000    | 0.40 s | 2,500/s    | 240 / 346 / 358 ms         |

During the second run the reports consumer handled 4 of its 300 jobs: the flood did not take the
evaluation queue's capacity. The first run's latency includes the relays starting up.

**What this does not show:** real evaluation work (scoring takes far longer than the probe), a
networked or managed database, SQS, several worker processes, or 1,000 real students saving
answers and polling at the same time. The 1,000-student validation belongs to an environment-level
load test (with OES-111), with the metrics backend in place.

## Adding a workload

1. Add the queue to `QUEUE_NAMES` and `QUEUE_CATALOG` (`src/queue/queue.constants.ts`) and a
   concurrency variable if it needs one.
2. Keep the work in a job table with a status, and add the wake trigger in a migration:
   `create trigger … after insert or update of status[, <due column>] on <table> for each row
execute function queue_outbox_wake('<queue>', '<ready statuses>', '<due column or empty>')`.
   (Or call `addOutboxEvent(trx, …)` in the transaction that creates the work.)
3. Bind the module's job: `queue: { name: '<queue>', source: '<table>' }` on its `BackgroundJob`.
4. For a new message type, register it with its payload schema in `MESSAGE_TYPES` and write a
   handler; use `processOnce` if its effect is not idempotent.

## Configuration

| Variable                          | Default    | Meaning                                                                                       |
| --------------------------------- | ---------- | --------------------------------------------------------------------------------------------- |
| `QUEUE_PROVIDER`                  | `postgres` | `postgres` or `sqs`                                                                           |
| `QUEUE_URL`                       | –          | SQS queue URL prefix (`https://sqs.<region>.amazonaws.com/<account-id>/`), required for `sqs` |
| `QUEUE_REGION`                    | from URL   | SQS region when the URL does not show it                                                      |
| `QUEUE_PREFIX`                    | `oes`      | Physical queue name prefix (`oes-prod`, `oes-staging`)                                        |
| `QUEUE_MAX_RETRIES`               | 5          | Deliveries in total                                                                           |
| `QUEUE_RETRY_BACKOFF_ENABLED`     | true       | Use the retry table (false: immediate retries)                                                |
| `QUEUE_EVALUATION_CONCURRENCY`    | 2          | Per process                                                                                   |
| `QUEUE_NOTIFICATION_CONCURRENCY`  | 3          | Per process                                                                                   |
| `QUEUE_BULK_UPLOAD_CONCURRENCY`   | 1          | Per process                                                                                   |
| `QUEUE_REPORT_CONCURRENCY`        | 1          | Per process                                                                                   |
| `QUEUE_OVERRIDES`                 | `{}`       | Per-queue JSON overrides                                                                      |
| `QUEUE_ALERT_DEPTH_THRESHOLD`     | 1000       | Backlog alert                                                                                 |
| `QUEUE_ALERT_AGE_SECONDS`         | 60         | Message and outbox age alert                                                                  |
| `QUEUE_ALERT_DLQ_THRESHOLD`       | 1          | Open dead letters per queue                                                                   |
| `QUEUE_WORKERS_ENABLED`           | true       | Consume queues (false: poll every job as before)                                              |
| `QUEUE_WORKER_QUEUES`             | all        | Names or priority groups this process consumes                                                |
| `QUEUE_POLL_INTERVAL_MS`          | 500        | Wait after an empty receive (postgres) and between relay runs                                 |
| `QUEUE_RECOVERY_POLL_INTERVAL_MS` | 30000      | Polling of queue-bound jobs while their queue is consumed                                     |
| `QUEUE_OUTBOX_RELAY_ENABLED`      | true       | Run the outbox relay in this process                                                          |
| `QUEUE_OUTBOX_BATCH_SIZE`         | 100        | Events per relay run                                                                          |
| `QUEUE_MONITOR_INTERVAL_MS`       | 30000      | Gauges, alerts and purges                                                                     |

## Not built

- Asynchronous answer saves and proctoring events (by decision, above); snapshot and certificate
  queues (no features yet).
- A frontend for the operator API.
- A metrics backend and the alert rules in it.
- SQS provisioning, and a run of the SQS adapter against real SQS.
- An environment-level load test with 1,000+ students.
- The correlation id of the HTTP request is not carried into trigger-written events (they use the
  event id); the job id in the payload links a message to its job and the job to its request.
