# Exam submission: manual, timeout, proctor-forced, receipt (Student, Proctor/Admin, System)

Extends [exam-runner-api.md](exam-runner-api.md) and [exam-recovery-api.md](exam-recovery-api.md) (envelopes
`{ data }`/`{ error }`, session cookie, ids are UUIDs, UTC `Z`, runner routes under
`/api/v1/student/exam-attempts/:attemptId`). Shared contract for backend AND frontend.

## Decisions (confirm with the business)

1. **One finalization flow.** `finalizeExamAttempt({ attemptId, submissionType, reason?, actor, idempotencyKey? })`
   (service in `exam-runner`) is the only code that ends an attempt. `submissionType` ∈ `MANUAL | TIMEOUT |
   PROCTOR_FORCED`; `actor` = `{ type: 'STUDENT' | 'SYSTEM' | 'PROCTOR', id? }`. In one transaction it: locks the
   attempt row (`for update`); if the attempt already has an `exam_submissions` row returns it (`created:
   false`); otherwise sets the final status, `submitted_at`, `submission_type`, inserts the **one** submission
   (unique `attempt_id`), evaluates (existing scoring/result), inserts the receipt (unique `submission_id`,
   unique `receipt_number`), enqueues the receipt email (idempotency key `EXAM_SUBMISSION_RECEIPT:{submissionId}`),
   audits. Everything commits or nothing does. The lazy finalize on expired reads (`GET questions/status`, writes)
   calls the same function with `TIMEOUT`/`SYSTEM`.
2. **Statuses.** The ticket's "TIMEOUT submission = SUBMITTED + type TIMEOUT" is **not** adopted for the status
   column: existing code, eligibility and dashboards use `AUTO_SUBMITTED` for expiry and "completed" lists
   `SUBMITTED, AUTO_SUBMITTED, DISQUALIFIED`. Final mapping (attempt `status` / `submissionType`):
   manual → `SUBMITTED` / `MANUAL`; expiry → `AUTO_SUBMITTED` / `TIMEOUT`; proctor → `FORCED_SUBMITTED` /
   `PROCTOR_FORCED`. `FORCED_SUBMITTED` is added to `ck_exam_attempts_status`, to `ck_exam_attempts_submitted`
   (needs `submitted_at`) and to every place that lists completed/finished statuses (grep `AUTO_SUBMITTED` across
   `src`; eligibility, previous-attempt counting, dashboards, runner guards). All three are terminal. Writes to a
   terminal attempt keep their existing errors (`EXAM_ALREADY_SUBMITTED` for the student's own submitted attempt,
   `ATTEMPT_NOT_ACTIVE` otherwise; a forced attempt answers `ATTEMPT_NOT_ACTIVE`).
3. **Timeout worker.** `processExpiredExamAttempts({ batchSize = 50, now? })` selects `IN_PROGRESS` attempts with
   `expires_at <= now()` ordered by `expires_at`, `for update skip locked`, and finalizes each with `TIMEOUT` in
   its **own** transaction (one failure never blocks the batch; it is logged and retried on the next run).
   Registered as a background job (`AppModule.jobs`, the polling-worker pattern used by payments) running every
   30 s; returns `{ processed, failed }`. Safe to run on several instances. `submitted_at` = `expires_at` for a
   timeout. The job is disabled in tests unless the test calls the function.
4. **Idempotency.** `POST /submit` takes optional `idempotencyKey` in the body or header `Idempotency-Key` (8–100
   chars `[A-Za-z0-9_:.-]`; the body wins if both). Table `exam_submission_idempotency` (idempotency_key unique,
   attempt_id, submission_id, request_type `SUBMIT | FORCE_SUBMIT`, response_payload jsonb, created_at). Same key +
   same attempt → the stored response is returned (200, header `Idempotent-Replay: true`) and nothing runs; the same key
   on another attempt/request type → 409 `IDEMPOTENCY_KEY_REUSED`. Without a key, a repeat on a finished
   attempt returns the existing submission anyway (the unique `attempt_id` is the real guard). Every repeat/duplicate
   (key replay, already submitted, lost race) writes the audit event `EXAM_SUBMISSION_DUPLICATE_REQUEST` (no second
   submission/result/receipt/email).
5. **Proctoring policy** (configurable, captured per attempt): `{ "enabled": true, "maxViolations": 5, "flagAfter":
   3, "action": "WARN" | "FLAG_FOR_REVIEW" | "FORCE_SUBMIT" }` (`flagAfter` 1..maxViolations, `maxViolations`
   1..50). Source order: template version column `proctoring_policy jsonb` (DRAFT-editable like `resume_policy`,
   validated, returned by the template API), else org setting `exams.proctoring-policy` (JSON, KNOWN_SETTINGS), else
   default `{ enabled: true, maxViolations: 5, flagAfter: 3, action: "FLAG_FOR_REVIEW" }`. Copied to
   `exam_attempts.proctoring_policy` at start (later edits never change a running attempt; attempts without it use
   the default). **Violations** are counted by the server from persisted `proctoring_events` of the attempt with
   type in `FULLSCREEN_EXIT, TAB_SWITCH, COPY_PASTE, CAMERA_DENIED, CAMERA_LOST, NO_FACE, MULTIPLE_FACES`
   (`WINDOW_BLUR`, network and session events are not violations). Evaluated right after each stored event: count <
   `flagAfter` → INFO/WARNING as today; count ≥ `flagAfter` → the event (and later ones) get severity `CRITICAL`
   (replaces the old "3rd FULLSCREEN_EXIT/TAB_SWITCH" rule; update tests); count ≥ `maxViolations` → apply `action`:
   `WARN`/`FLAG_FOR_REVIEW` nothing more, `FORCE_SUBMIT` → `finalizeExamAttempt(PROCTOR_FORCED, actor SYSTEM,
   reasonCode PROCTORING_VIOLATION_THRESHOLD, details {threshold, violationCount})` inside the same request (the event
   POST then answers 200 `{ data: { recorded: true, attemptStatus: "FORCED_SUBMITTED" } }`; otherwise 201 as today).
   `enabled: false` → no flagging or forcing (events are still stored).
   Since migration 202612210001 the policy is evaluated by the proctoring rule engine, and a template may carry
   configurable violation rules instead (weights, integrity score, thresholds, pause): see
   docs/proctoring-rules-api.md.
6. **Forced submission by a proctor/admin.** `POST /api/v1/proctor/exam-attempts/:attemptId/force-submit`. There is no
   PROCTOR role: allowed roles `ORGANIZATION_ADMIN` and `PORTAL_ADMIN` with a **new permission
   `attempts:force-submit`** (RBAC seed migration; same organization as the attempt, else 404). Strict body:
   `{ "reasonCode": "PROCTORING_VIOLATION_THRESHOLD" | "MANUAL_PROCTOR_ACTION" | "IDENTITY_MISMATCH" | "OTHER",
   "reason": string 5..500, "violationCount"?: int (informational, ignored), "idempotencyKey": string (required) }`.
   For `PROCTORING_VIOLATION_THRESHOLD` the server recounts the violations and requires count ≥ the attempt's
   `maxViolations` (and `enabled`), else 409 `THRESHOLD_NOT_REACHED` with `details` showing the real count; the other
   reason codes are a human decision and need no threshold. Finalizes with `PROCTOR_FORCED` (`forced_reason`,
   `forced_by` = user id, `forced_at`). Response `data`: `{ attemptId, submissionId, status: "FORCED_SUBMITTED",
   submissionType: "PROCTOR_FORCED", submittedAt, alreadySubmitted: false }`; when the attempt was already finished
   (any type) 200 with the existing submission and `alreadySubmitted: true` (never changes it). 404 unknown attempt,
   403 other roles. Proctors never change answers or scores here. Admin UI for this is **not built** (API only).
7. **Submission summary.** `GET /submission-summary` (student, ownership, session rules of the recovery contract, no
   write; does not finalize an expired attempt differently from `GET /status`: it finalizes lazily first). `data`:
   `{ attemptId, status, totalQuestions, answered, unanswered, markedForReview, answeredAndMarked, remainingTimeSeconds,
   serverTime, canSubmit }`; `canSubmit` is true only while `IN_PROGRESS` and not expired. Counts come from the
   persisted rows (`answered` = answer present; `markedForReview` = flagged, answered or not; `answeredAndMarked` =
   both; `unanswered = total − answered`). For a finished attempt: the same counts, `remainingTimeSeconds: 0`,
   `canSubmit: false`.
8. **Submit** (`POST /submit`, strict body `{ "submissionType": "MANUAL" | "AUTO", "idempotencyKey"?: string }`;
   `AUTO` = the browser timer reached zero). The server decides the real type: past `expires_at` it is `TIMEOUT`
   whatever was sent; before it, `AUTO` is treated as `MANUAL`. Response `data`: `{ attemptId, submissionId, status,
   submissionType, submittedAt, receiptNumber, autoSubmitted, answeredCount, unansweredCount, markedForReviewCount }`
   (superset of the old shape).
9. **Receipt.** `GET /submission-receipt` (student, own finished attempt; 409 `ATTEMPT_NOT_ACTIVE` while still running;
   404 otherwise): `data`: `{ receiptNumber, submissionId, attemptId, submissionType, submittedAt, status,
   studentName, examName, level, levelName, examCycle: string|null, totalQuestions, answered, unanswered,
   markedForReview, resultStatus: "PENDING_REVIEW" | "PUBLISHED" | "WITHHELD", documentUrl: null, generatedAt }`.
   Receipt number: `REC-<year>-<6-digit zero-padded database sequence>`. No marks/outcome are returned. No violation
   or proctoring details are ever in student responses; a forced submission shows only the generic reason text.
   `GET /questions` for a finished attempt (existing) also returns `submission: { submissionId, receiptNumber,
   submissionType, submittedAt, answered, unanswered, markedForReview } | null`.
10. **Receipt email.** New email event type `EXAM_SUBMISSION_RECEIPT` with a seeded default template (placeholders:
    studentName, examName, submissionId, receiptNumber, submittedAt, submissionType, answered, unanswered,
    markedForReview). Enqueued through the existing `EmailNotificationQueue.enqueue` **inside the finalize
    transaction** with idempotency key `EXAM_SUBMISSION_RECEIPT:{submissionId}` (one row per submission; a
    provider outage only affects the delivery job's retries, never the submission). Always sent (not subject to the
    email preference), like payment emails. Follow how other modules add an email event type and its template.
11. **Audit events** (`audit` service, actor student/system/user): `exam-attempts.submit.manual`,
    `exam-attempts.submit.timeout`, `exam-attempts.submit.proctor-forced` (with reasonCode, reason, threshold,
    violationCount, actor), `exam-attempts.submit.duplicate-request`. Names follow the existing convention in the
    module; the ticket's names (`EXAM_SUBMIT_MANUAL` …) are stored in `details.event` too. Replace the older
    `exam-attempts.submitted` event.

## Storage (migration `202612140001_exam_submission`)

- `exam_attempts`: add `forced_reason varchar(500)`, `forced_by uuid → users`, `forced_at timestamptz`,
  `proctoring_policy jsonb`; `submission_type` (exists from the recovery migration, now MANUAL | TIMEOUT |
  PROCTOR_FORCED: normalize existing `AUTO` values to `TIMEOUT`, `MANUAL` stays); extend the status checks.
- `exam_submissions` (id, organization_id, attempt_id **unique**, student_id, submission_type, submitted_at,
  receipt_number, actor_type `STUDENT|SYSTEM|PROCTOR`, actor_id, reason varchar(500), answered_count,
  unanswered_count, marked_count, created_at). Backfill one row per already finished attempt.
- `exam_submission_receipts` (id, submission_id **unique**, receipt_number **unique**, generated_at, document_url).
  Sequence `exam_receipt_number_seq`. Backfill for finished attempts.
- `exam_submission_idempotency` (above). Index on `exam_attempts (expires_at) where status = 'IN_PROGRESS'` exists.
- `exam_template_versions.proctoring_policy jsonb`.
- RBAC: permission `attempts:force-submit` for ORGANIZATION_ADMIN and PORTAL_ADMIN.
- Email event type + default template seed (follow the email-templates module's mechanism).

## Frontend behaviour (binding)

- **Submit click:** flush the answer queue (recovery contract); if answers are still PENDING because the student is
  offline or the sync failed: show a clear blocking warning "Your latest answers have not reached the server. Reconnect
  and try again." with Retry; the student may keep answering; submission is **not** allowed (offline finalization is not
  supported). Otherwise `GET /submission-summary`, then the dialog: total, answered, unanswered, marked, answered +
  marked, remaining time (live from the server clock offset), "This cannot be undone", Cancel / Submit Exam. If
  `canSubmit` is false go to the submitted state (reload `GET /questions`).
- **Submit:** `POST /submit` with an `idempotencyKey` generated once per submit action (`SUB-<attemptId>-<random>`,
  kept in `sessionStorage` until a response arrives so retries reuse it). Network failure → keep the dialog in a
  "Retrying…" state with the same key (backoff), never resubmitting with a new key. On success: stop timers, clear the
  recovery cache, go to the confirmation page.
- **Timer zero:** the browser sends `submissionType: "AUTO"`; if the call fails it retries; meanwhile the server worker
  also finalizes. Polling `/status` flips the UI to the submitted state when the server says the attempt is finished.
- **Server-finished while open** (status poll, an event post answering `FORCED_SUBMITTED`, or any `ATTEMPT_NOT_ACTIVE`):
  show the confirmation page with the right message from `submissionType`: MANUAL "Your submission has been recorded
  successfully."; TIMEOUT "Your exam was automatically submitted because the exam time expired."; PROCTOR_FORCED
  "Your exam was submitted automatically because the configured proctoring violation threshold was reached." (no
  counts or details).
- **Confirmation page** (replaces the current submitted view): "Exam Submitted Successfully", exam, submission ID, receipt
  no., submitted at, answered/unanswered/marked, the message above, "View Receipt" → receipt page.
- **Receipt page** `…/exam-attempts/:attemptId/receipt` (own route, same access, outside the exam chrome): the receipt
  data, a Print button (`window.print`, print stylesheet), never marks.
- Template editor: add the proctoring policy (enabled, maxViolations, flagAfter, action) next to the resume policy.

## Not built

Admin/proctor UI for force submit and for reviewing flagged attempts, PDF receipts (`documentUrl` stays null),
offline finalization, result publishing, SMS/WhatsApp receipt.

## Changes during implementation

- **Where it lives.** `finalizeExamAttempt`, `processExpiredExamAttempts` and `recordAudit` are in
  `src/modules/exam-runner/exam-submission.ts`; the proctor route is a second module `exam-proctor`
  (`/api/v1/proctor/exam-attempts`) next to `exam-runner`. `POST /start` closes expired attempts through
  the same function (before this change it only flipped the status, with no result, receipt or email).
- **Clock wins over the request.** Not only `MANUAL`: a forced submission that arrives after the
  deadline is also stored as `TIMEOUT` / `AUTO_SUBMITTED` (the server clock decides, decision 8). A browser
  `AUTO` sent before the deadline is stored as `MANUAL`.
- **Submit on a finished attempt** returns the existing submission with 200 for all three types
  (also `FORCED_SUBMITTED`); other writes on a forced attempt are `ATTEMPT_NOT_ACTIVE`, on a manually or
  automatically submitted one `EXAM_ALREADY_SUBMITTED`. A disqualified/abandoned attempt has no submission:
  submit and force answer `ATTEMPT_NOT_ACTIVE`.
- **Proctor events.** `POST /proctor-events` answers **200** `{ recorded: true, attemptStatus:
  "FORCED_SUBMITTED" }` when that very event ended the exam (policy `FORCE_SUBMIT`), else 201/202 as before.
  The violation types are `FULLSCREEN_EXIT, TAB_SWITCH, COPY_PASTE, CAMERA_DENIED, CAMERA_LOST, NO_FACE,
  MULTIPLE_FACES`; with the default policy the 3rd violation is `CRITICAL` (as before for fullscreen/tab; now
  a copy/paste or camera event counts too). `NO_FACE`/`MULTIPLE_FACES` cannot be posted by a browser (they
  are not accepted event types yet); they count when something else stores them.
- **Statuses in responses.** `GET /questions` and `GET /status` can now report `FORCED_SUBMITTED`; the
  `status` of the submit/receipt responses is one of the three finished statuses. `GET /status` still has
  `autoSubmitted` (true only for `AUTO_SUBMITTED`) and `submittedAt`.
- **Audit.** `exam-attempts.submitted` is replaced by `exam-attempts.submit.manual | .timeout |
  .proctor-forced` and `exam-attempts.submit.duplicate-request` (the ticket's names are in
  `metadata.event`); `exam-attempts.proctor-flagged` now carries `criticalEvents` and `violations`.
  A duplicate is audited for a key replay (`reason: IDEMPOTENCY_REPLAY`) and for a repeat on a finished
  attempt (`ALREADY_SUBMITTED`). Events caused by the worker or by a student's request that only noticed an
  expiry have the system actor.
- **Idempotency.** `Idempotent-Replay` is exposed through CORS. A key is stored in the same transaction
  as the finalization; a key already used for another attempt or request type is `409
  IDEMPOTENCY_KEY_REUSED` and rolls everything back. The stored response is returned as it was (not
  recomputed).
- **Receipt.** `examCycle` is always `null` (exams have no cycle yet). `resultStatus` is `PENDING_REVIEW` while
  the result is `PROVISIONAL` or missing. `GET /submission-receipt` finalizes an expired attempt first, so
  it exists the moment it is asked for. Receipt numbers come from one database sequence
  (`REC-<year of submission, UTC>-<6 digits>`); the sequence is global, so numbers never repeat but a
  year's numbers do not restart.
- **Receipt email template.** The migration inserts an active English `EXAM_SUBMISSION_RECEIPT` template for
  every organization that exists when it runs. An organization created later has to create one in the email
  template screen (the module has no per-organization default provisioning); without an active template the
  receipt and submission are still created and the email is simply not queued (`NO_ACTIVE_TEMPLATE`).
- **Backfill.** Attempts already `SUBMITTED`/`AUTO_SUBMITTED` get a submission (type from the old
  `submission_type`, `AUTO` mapped to `MANUAL` when submitted and `TIMEOUT` when auto-submitted) and a
  receipt; no email is queued for them.
- **Worker cadence.** The shared poller wakes every `JOBS_POLL_INTERVAL_MS` (2 s); the expiry job runs its
  sweep every 30 s itself and drains again immediately only while full batches (50) are found. A failed
  attempt is logged and found again on the next sweep.
- **New error codes:** `IDEMPOTENCY_KEY_REUSED` (409), `THRESHOLD_NOT_REACHED` (409, `details[0]` says
  "N of M violations recorded.").

- **Evaluation moved out of the submit flow** (docs/exam-evaluation-api.md): `finalizeExamAttempt` no longer scores or creates the `results` row; it queues one evaluation job in the same transaction and a worker evaluates it afterwards. The receipt, submission and receipt email are unchanged.
