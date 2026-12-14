# Proctoring event log: ingestion, timeline and retention

Every proctoring event of an exam attempt is stored once, with server and client times, the
student's context and the request it came in, in an append-only log that reviewers can query.
Related contracts: browser events (`exam-runner-api.md`, "POST /proctor-events"), webcam
snapshots and detections (`exam-monitoring-api.md`), the policy (`exam-submission-api.md`).

## API gaps from the requirement sheet

R48 (`POST /api/attempts`) and R49 (`GET /api/attempts/{id}`) start and read an attempt; they do
not cover proctoring events. Before this ticket the backend already had:

- `POST /api/v1/student/exam-attempts/:id/proctor-events` (one event, idempotent on `eventId`);
- `GET /api/v1/proctor/exam-attempts/:id/evidence` (all events and snapshots of an attempt).

This ticket adds the missing routes:

| Need | Route |
| --- | --- |
| Batch event submission | `POST /api/v1/student/exam-attempts/:attemptId/proctor-events/batch` |
| Event timeline with filters | `GET /api/v1/proctor/exam-attempts/:attemptId/events` |
| One event with its evidence | `GET /api/v1/proctor/exam-attempts/:attemptId/events/:eventId` |

## POST `/student/exam-attempts/:attemptId/proctor-events/batch`

Student (`attempts:take`, STUDENT) with the runner's `X-Exam-Session-Id` header.

```json
{
  "events": [
    {
      "eventType": "TAB_SWITCH",
      "eventId": "pe-6f1c…",
      "occurredAt": "2026-12-12T10:04:05.120Z",
      "metadata": {},
      "questionId": "uuid",
      "sectionId": "section-2",
      "snapshotRef": "ws-91ab…"
    }
  ],
  "device": {
    "platform": "Windows", "language": "en-IN", "timeZone": "Asia/Kolkata",
    "screen": "1920x1080", "viewport": "1280x720", "pixelRatio": 1.25,
    "cores": 8, "memoryGb": 8, "touch": false, "connection": "4g"
  }
}
```

- 1 to 50 events, in the order they happened. `eventId` (8 to 64 of `A-Z a-z 0-9 _ -`) is required
  and reused by every retry. `eventType` and `metadata` follow `exam-runner-api.md`.
- `questionId` and `sectionId` say where the student was. A question the attempt does not have is
  not recorded. A known question's section wins over `sectionId`.
- `snapshotRef` is the browser's `snapshotId` of the webcam snapshot taken for the event. The
  timeline links them whichever arrives first.
- `device` is optional and every field in it is optional. The IP and the user agent are never
  taken from the body: they come from the request.
- Severity is assigned by the server, never by the browser: a client could otherwise downgrade
  its own violations.

Response `200`:

```json
{
  "data": {
    "results": [
      { "eventId": "pe-6f1c…", "status": "STORED", "reason": null, "severity": "WARNING", "violation": true }
    ],
    "attemptStatus": "IN_PROGRESS",
    "late": false,
    "violationCount": 2, "maxViolations": 5, "flagAfter": 3, "policyEnabled": true,
    "action": "FLAG_FOR_REVIEW"
  }
}
```

Per event, `status` is one of:

| Status | Meaning |
| --- | --- |
| `STORED` | The event was written. |
| `DUPLICATE` | That `eventId` was already stored, or appears earlier in the same batch. Nothing is written. |
| `DROPPED` | Not written, for the `reason` given: `EVENT_LIMIT` (200 per attempt), `REPEATED_NETWORK_STATE` (one disconnect/reconnect pair per outage) or `AFTER_ATTEMPT_END`. |
| `REJECTED` | `INVALID_METADATA`: the metadata does not fit the type. The other events of the batch are still stored. |

The browser drops every event that has a status and keeps nothing: a retry cannot change the
result.

Processing: one transaction per batch, under the attempt's row lock. The duplicate check, the
violation count and the policy therefore see each event exactly once, even when two tabs or
retries race. A violation that reaches `maxViolations` under `FORCE_SUBMIT` ends the attempt in the
same transaction, and `attemptStatus` is then `FORCED_SUBMITTED`.

**Late events (offline replay).** If the attempt has ended (submitted, auto-submitted at time-up,
or forced), the batch is still accepted for 24 hours after the end. Only events that happened
before the end are kept, with 60 seconds allowed for clock skew. They are stored for review only:
they never count toward the finished attempt's policy and do not touch its activity time. The
response says `late: true`. After 24 hours the batch is refused with `409 ATTEMPT_NOT_ACTIVE`.

The single-event route `POST /proctor-events` now accepts the same `questionId`, `sectionId`,
`snapshotRef` and `device` fields and records the same origin. Its contract is otherwise
unchanged, including the `409` once the attempt has ended.

Errors: `400` (body), `401`/`403`, `404 ATTEMPT_NOT_FOUND` (not the student's attempt),
`409 ATTEMPT_NOT_ACTIVE`, `409` session replaced (see `exam-recovery-api.md`).

## GET `/proctor/exam-attempts/:attemptId/events` (timeline)

Reviewers only (`proctoring:read`: Organization, Portal and School Admin), within their tenant. An
attempt of another organization or school is `404`.

The query takes these filters, combined with AND:

| Parameter | Meaning |
| --- | --- |
| `types` | Comma-separated event types, browser or server. |
| `severities` | `INFO`, `WARNING`, `CRITICAL`. |
| `source` | `CLIENT` or `SERVER`. |
| `violationsOnly` | `true` or `false`. |
| `from`, `to` | ISO times, applied to `occurredAt`. |
| `limit` | 1 to 200, default 100. |
| `cursor` | The previous page's `nextCursor`. |

Events come oldest first. `total` counts every event that matches the filters, across all pages.

Each item:

| Field | Meaning |
| --- | --- |
| `id`, `clientEventId` | The server's id, and the browser's `eventId`. |
| `type`, `severity`, `violation` | What happened, and whether it counts toward the policy. |
| `source` | `CLIENT` (browser report) or `SERVER` (detection or session event). |
| `occurredAt` | The authoritative time: the browser's claim clamped into the attempt. |
| `clientOccurredAt` | The browser's clock, unchanged. |
| `receivedAt` | Server time of storage. |
| `sessionId` | The browser session that sent the event. |
| `questionId`, `questionPosition`, `sectionPosition`, `sectionName` | Where the student was. |
| `confidence` | 0 to 1, detections only. |
| `snapshot` | `{ id, capturedAt, imageAvailable }`, or `null`. |
| `origin` | `{ ip, userAgent, correlationId }` of the request that delivered the event. |
| `device`, `details` | The browser's device details, and the event metadata. |

The response is `{ attempt: { attemptId, examId, examTitle, studentId, studentName, status,
startedAt, submittedAt }, total, items, nextCursor }`. Each read is audited as
`proctoring.timeline.viewed`, with the filters used.

## GET `/proctor/exam-attempts/:attemptId/events/:eventId`

Returns `{ attempt, event, snapshot }`, where `snapshot` is the full snapshot record, the same as
in `/evidence`. The image itself is `GET …/snapshots/:snapshotId/image`. Each read is audited as
`proctoring.event.viewed`. An event of another attempt returns `404`.

## Storage (migration `202612200001_proctoring_event_log`)

`proctoring_events` columns, including those added by earlier migrations:

| Columns | Meaning |
| --- | --- |
| `id` | The event id. |
| `organization_id`, `attempt_id`, `student_id` | Owner. `student_id` is copied from the attempt on insert and backfilled for existing rows. |
| `event_type`, `severity`, `source` | What happened and who reported it. |
| `occurred_at` | Authoritative time. |
| `client_occurred_at` | The browser's claim. |
| `created_at` | Server receipt. |
| `client_event_id` | The idempotency key, unique per attempt. |
| `session_id` | The browser's exam session. |
| `question_id`, `section_position` | The student's context. |
| `snapshot_id` | The snapshot the server analysed (detections). |
| `client_snapshot_ref` | The browser's snapshot id (browser events). |
| `confidence` | Detections only. |
| `client_ip`, `user_agent`, `correlation_id` | From the request. |
| `device` | JSON object, 2 KB at most. |
| `details` | The event metadata. |
| `retention_until` | When the retention job deletes the row. |

Indexes:

- `(attempt_id, occurred_at)`, which serves the timeline: an attempt holds at most 200 events, so
  the filters are cheap within it;
- the unique `(attempt_id, client_event_id)`;
- `(student_id, occurred_at)`;
- `(organization_id, occurred_at)`;
- `retention_until`.

There is no separate `audit_logs` row per event. The event log is the record, and reviewer reads
of it are audited in `audit_events`.

## Immutability and retention

- **Append-only.** A database trigger refuses `UPDATE` and `TRUNCATE` on `proctoring_events`, and
  refuses `DELETE` unless the transaction has set `oes.proctoring_purge = on`. Only the retention
  job sets it, in its own transaction. No application route edits or deletes an event. As a
  consequence, an attempt or organization that has events cannot be hard-deleted.
- **Retention (setting `proctoring.retention`).** Takes `{ eventDays?: 30–730, snapshotDays?:
  7–730 }`; both default to 90. `retention_until` is set from the setting when the row is written,
  so a later change never shortens or extends evidence already stored. The hourly job
  `proctoring-retention` deletes snapshot images past retention (the row stays, marked purged) and
  event rows past retention, in batches.
- **Access.** Only the reviewer routes above return events, and only inside the reviewer's tenant.
  IP, user agent and device details are personal data: they appear only there, never in student
  responses, and every read is audited.

## Capacity: 1,000 concurrent exam takers

Ingestion is synchronous: no queue. The policy (warning count, `FORCE_SUBMIT`) has to be decided
when the event arrives, and batching keeps the load small.

- **Expected load.** The browser sends a batch at most every 3 seconds, and only when it has
  events, so 1,000 takers produce well under 333 requests per second. In practice it is far fewer:
  most takers have nothing to report most of the time.
- **Cost per batch.**
  - One short transaction: the attempt's row lock, five indexed reads scoped to one attempt, and
    one insert per event.
  - Locks are per attempt, so takers never wait for each other.
  - The per-attempt cap of 200 events bounds both storage and work.
- **Load test.** `node scripts/load/proctor-events-load.mjs` simulates N takers that each send a
  batch every few seconds. It reports p50, p95 and p99 latency, the status breakdown and the error
  rate, and exits 1 when the target is missed. Run it against staging, never production; the
  script header says how to prepare the sessions.
- **Proposed target (to be agreed).** With 1,000 takers, each sending a batch of 3 events every
  5 seconds for 5 minutes: p95 at or under 500 ms, and an error rate at or under 1 %.
- **Not yet run.** No staging environment with 1,000 prepared attempts was available while this
  was built, so the target is not verified.
- **If the target is missed,** the first levers are the database pool size and the
  connection-pool limits.
