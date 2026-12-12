# Exam answer recovery: offline queue, bulk sync, versions, resume, sessions (Student)

Extends [exam-runner-api.md](exam-runner-api.md) (read it first: envelopes, cookie, routes under
`/api/v1/student/exam-attempts/:attemptId`, error format, decisions). Shared contract for backend AND
frontend. Server = source of truth for answers, status, remaining time and resume count. The browser
cache (IndexedDB) is only a recovery aid.

## Decisions (confirm with the business)

1. **Answer versions.** `attempt_answers` gets `answer_version integer not null default 0` (server version,
   +1 on every accepted change) and `client_version integer` (highest `clientAnswerVersion` accepted).
   The browser keeps one monotonically increasing edit counter per (attempt, question) and sends it as
   `clientAnswerVersion` (PUT) / `clientVersion` (sync). The server accepts a write when
   `clientVersion > stored client_version` (or none stored). **Equal version and same answer = duplicate**:
   returns the stored state, `answer_version` unchanged (idempotent). Equal version with a different
   answer, or a lower version = **409 `STALE_ANSWER_VERSION`** with `serverVersion`, `clientVersion` (the
   stored one) and the current `answer` (`null` if none); nothing is written. A request without a version
   keeps the old behaviour (last write wins, server version +1). After a resume the client continues its
   counter from `max(local, clientVersion returned by GET /questions)`. The mark-for-review PATCH does not
   use versions.
2. **Resume policy** (configurable per template and captured per attempt):
   `{ "enabled": true, "maxResumes": 5, "allowNewTabResume": true, "allowBrowserRestart": true,
   "timerContinuesWhileOffline": true }`. `maxResumes` 0..20. `timerContinuesWhileOffline: false` is
   **not supported** (validation 400 on the template; the clock never pauses). Source, first that exists:
   the template version's `resume_policy` (new jsonb column on `exam_template_versions`, editable only in a
   DRAFT version, validated, shown/saved by the template API and its editor; audited by the existing template
   audit), else the organization setting `exams.resume-policy` (JSON, same shape, `KNOWN_SETTINGS`), else the
   defaults above. **Captured at start** into `exam_attempts.resume_policy jsonb`, `max_resumes`: later
   changes never touch a running attempt. `enabled: false` means no resume after the first session (a second
   session is rejected with `RESUME_NOT_ALLOWED`).
3. **Sessions.** Each browser tab/profile that opens the runner has a `sessionId` the client generates
   (8–64 chars `[A-Za-z0-9_-]`, kept in `sessionStorage`, so a refresh keeps it and a new tab/browser gets a new
   one). Table `exam_attempt_sessions` (id, attempt_id, student_id, session_id, status `ACTIVE | ENDED |
   REPLACED`, started_at, last_heartbeat_at, ended_at, ip, user_agent; unique (attempt_id, session_id)); at
   most one ACTIVE per attempt (partial unique index). Attempt columns: `resume_count smallint default 0`,
   `last_resumed_at`, `active_session_id` (the session_id text), `last_activity_at` (exists; updated on every write).
   A session is **stale** when its `last_heartbeat_at` is older than 60 s. Heartbeat = every runner request
   that carries the header `X-Exam-Session-Id: <sessionId>` (the client sends it on all runner calls and
   `GET /status` every ~20–30 s). Add the header to CORS allowed headers.
4. **`POST /resume` rules** (a state change, so POST, not GET as in the ticket; the client calls it once when
   the runner page mounts). In one transaction under a row lock on the attempt:
   - attempt finished/expired → 409 `ATTEMPT_NOT_ACTIVE` / `EXAM_TIME_EXPIRED` (lazy finalize as today).
   - no session ever recorded for the attempt → create ACTIVE session, event `SESSION_STARTED`, **not** a
     resume (`sessionStatus: "STARTED"`).
   - the body's `sessionId` equals the ACTIVE session → refresh the heartbeat only (`"CONTINUED"`, not
     counted: a refresh/StrictMode double call never burns a resume).
   - otherwise it is a resume of a different session: if the active one is still fresh it is a **new tab**
     (needs `allowNewTabResume`, else 409 `SESSION_ACTIVE_ELSEWHERE`); if it is stale/ended it is a **browser
     restart/crash** (needs `allowBrowserRestart`, else 403 `RESUME_NOT_ALLOWED`). Also needs `policy.enabled`.
     `resume_count + 1 > max_resumes` → **403 `MAX_RESUMES_EXCEEDED`**, nothing changes. Else the old
     session becomes `REPLACED` (event `SESSION_ENDED`), a new ACTIVE one is inserted, `resume_count` += 1,
     `last_resumed_at` = now, events `SESSION_STARTED` and `EXAM_RESUMED` (`details`: resumeNumber, sessionId,
     remainingTimeSeconds, reason `NEW_TAB | BROWSER_RESTART`), `sessionStatus: "RESUMED"`.
   - Concurrent resumes: the row lock serializes them; exactly one wins per distinct session, the count is
     right, and a loser whose takeover is now the active session is told 409 `SESSION_REPLACED`.
   - **Enforcement.** Once an attempt has any session row, every write (`PUT answers`, `sync`, `PATCH review`,
     `navigate`, `submit`, `proctor-events`) and `GET /questions|status` needs the header and it must equal the
     ACTIVE session, else **409 `SESSION_REPLACED`** ("This exam is open in another window. Continue
     there, or reload to take it over."). `POST /resume` is the only way to take over. An attempt with no
     session rows (started before this feature) is not enforced.
   Body `{ "sessionId": "…", "reason": "AUTO" (optional, informational) }` (strict). Response `data`:
   `{ "attemptId", "status": "IN_PROGRESS", "resumeAllowed": true, "sessionId", "sessionStatus": "STARTED" |
   "CONTINUED" | "RESUMED", "resumeCount", "maxResumes", "resumesRemaining", "serverTime", "expiresAt",
   "remainingTimeSeconds", "lastSavedAt": "…Z"|null, "policy": { "allowNewTabResume", "allowBrowserRestart",
   "timerContinuesWhileOffline": true } }`. `lastSavedAt` = latest `attempt_answers.updated_at`. Refusals use the
   standard error body; `MAX_RESUMES_EXCEEDED` and `RESUME_NOT_ALLOWED` add `details: [{ field: "supportContact",
   issue: "<value>" }]` only when the organization setting `support.contact` exists (check the settings catalog;
   if no such key exists leave the details out and say so in the doc).
5. **Clock.** Unchanged: the server clock never pauses; remaining time always comes from `expires_at`.
6. **Proctor/audit events.** Extend `ck_proctoring_events_type` (migration) with `NETWORK_DISCONNECTED`,
   `NETWORK_RECONNECTED`, `EXAM_RESUMED`, `SESSION_STARTED`, `SESSION_ENDED`; add `proctoring_events.session_id
   varchar(64)`. Clients may post only `NETWORK_DISCONNECTED` and `NETWORK_RECONNECTED` (plus the existing
   types); the other three are server-written (a client sending them gets 400). Severity INFO for all five.
   Every event stores the session id (header) and the server time. **Outage dedup:** a `NETWORK_DISCONNECTED`
   is dropped (202 `recorded:false`) when the latest NETWORK_DISCONNECTED/RECONNECTED event of the attempt is
   already a DISCONNECTED; a `NETWORK_RECONNECTED` is dropped when the latest one is not a DISCONNECTED.
   `NETWORK_LOST` (old type) keeps working, not deduped. These events do not count toward the CRITICAL flag.
   The client sends the pair after it is back online (with the real `occurredAt` of each, clamped by the
   server) and `metadata.pendingAnswers`, `connectionType` when known.
7. **Bulk sync** `POST /answers/sync`: strict body `{ "answers": [ { "questionId", "answer": {…}|null,
   "clientVersion": int>=1, "clientTimestamp"? } ] }`, 1..100 items. Attempt-level problems reject the whole
   request with the standard error (404 attempt, 409 `EXAM_TIME_EXPIRED | ATTEMPT_NOT_ACTIVE |
   EXAM_ALREADY_SUBMITTED | SESSION_REPLACED`, 403 `SECTION_ACCESS_DENIED` is **per item**). Otherwise each item is
   processed independently and in order of `(questionId groups, clientVersion asc)` inside one transaction per
   item, with the same validation as the PUT. Response 200 `data`: `{ "synced": [ { "questionId",
   "serverVersion", "clientVersion", "status": "SYNCED" | "DUPLICATE", "answerStatus": <palette status>,
   "savedAt" } ], "failed": [ { "questionId", "code": "STALE_ANSWER_VERSION" | "INVALID_ANSWER" |
   "QUESTION_NOT_FOUND" | "SECTION_ACCESS_DENIED", "message", "serverVersion"?, "clientVersion"?, "answer"? (the
   server's, for STALE) } ], "remainingTimeSeconds", "serverTime" }`. A repeated request returns DUPLICATE for
   the already stored versions.
8. **Changes to existing responses.** `PUT /answers/:questionId` accepts optional `clientAnswerVersion` and
   returns also `attemptId`, `answer` (what is stored), `serverVersion`, `clientVersion`. `GET /questions`
   returns per question `serverVersion` and `clientVersion` (0 when unanswered) and top level `resumeCount`,
   `maxResumes`, `sessionId` (the active session's id, informational). `GET /status` also refreshes the heartbeat
   and returns `resumeCount`, `maxResumes`.
9. **Retention.** The server keeps the answers and events as they are. The browser removes its cache after a
   confirmed submit / `AUTO_SUBMITTED` / expiry (see the frontend section) and purges anything older than 48 h.

## Frontend behaviour (contract for the runner)

- **IndexedDB** database `oes-exam-recovery` (feature-detected; if unavailable fall back to memory and show
  "Offline saving is not available in this browser"). Store `answers`, key `[attemptId, questionId]`:
  `{ attemptId, questionId, answer: {optionId}|{text}|null, clientVersion, serverVersion?, syncStatus:
  'PENDING'|'SYNCING'|'SYNCED'|'FAILED'|'DISCARDED', updatedAt }`. Also store `meta` `{ attemptId, sessionId?,
  lastSyncedAt }`. **Nothing else**: no question text, options, keys, tokens, student data.
- On change: update the UI, write IndexedDB (PENDING, `clientVersion` = previous + 1), then send (PUT, async,
  never blocking navigation). Success → SYNCED + `serverVersion`; network failure/timeout → stays PENDING,
  indicator "Saved locally — waiting for connection"; `STALE_ANSWER_VERSION` → replace the cache and UI with the
  returned server answer, mark SYNCED; fatal codes (`EXAM_TIME_EXPIRED`, `ATTEMPT_NOT_ACTIVE`,
  `EXAM_ALREADY_SUBMITTED`, `SESSION_REPLACED`) → mark remaining PENDING as DISCARDED (kept for audit, never
  sent) and show the matching state.
- Offline detection: `online`/`offline` events + failed requests; on offline post `NETWORK_DISCONNECTED` when
  back online (queue it); on reconnect: flush via `POST /answers/sync` (oldest first, batches of ≤ 50), backoff
  1 s, 2 s, 4 s … max 30 s with jitter, no tight loops, then re-sync the clock, post `NETWORK_RECONNECTED` with
  `pendingAnswers`, refresh `GET /questions` to reconcile palette (server wins unless a PENDING local item has a
  higher `clientVersion` than the server's).
- Mount: `POST /resume` (sessionId from `sessionStorage`, generated once per tab) → then `GET /questions`, merge
  PENDING local items, sync them. All runner calls send `X-Exam-Session-Id`. Handle `SESSION_REPLACED`
  ("open in another window", with a "Use this window" button calling `POST /resume`), `MAX_RESUMES_EXCEEDED`,
  `RESUME_NOT_ALLOWED`, `SESSION_ACTIVE_ELSEWHERE` with clear messages, no new attempt, no timer reset, support
  contact when provided; keep local answers (DISCARDED when they can no longer be sent).
- A visible, non-blocking sync indicator with the count of pending answers; `beforeunload` warns only while
  something is PENDING. Cache cleanup after confirmed submit/expiry; purge records older than 48 h on load.

## Storage (migration `202612130001_exam_recovery`)

`attempt_answers`: `answer_version`, `client_version`. `exam_attempts`: `resume_count`, `max_resumes`,
`resume_policy jsonb`, `last_resumed_at`, `active_session_id varchar(64)`. `exam_attempt_sessions` (above).
`proctoring_events`: `session_id varchar(64)` + new event types in the check. `exam_template_versions`:
`resume_policy jsonb` (null = use the organization setting / defaults).

## Not built

Offline pause of the clock, device fingerprinting beyond IP/user agent, multi-session exams, background
heartbeat sweeper (staleness is computed on read), admin screen for the organization setting (settings API only).

## Changes during implementation

- **Stale-version error body.** The error response has no free-form fields, so `STALE_ANSWER_VERSION` carries
  its data in `error.details`: `[{ field: "serverVersion", issue: "5" }, { field: "clientVersion", issue: "4" },
  { field: "answer", issue: "<JSON of the server's answer, or null>" }]` (values are strings; parse them). In a bulk
  sync the same data is typed in `failed[]` (`serverVersion`, `clientVersion`, `answer`). Status 409.
- **Bulk sync is one transaction** under the attempt row lock (not one per item): every item is validated before
  it writes, so an item that fails writes nothing and the others still commit. Items are applied sorted by
  question, then by `clientVersion` ascending, and `synced[]` follows that order.
- **Resume is `POST /resume`** (a state change); the ticket's GET is not provided. `reason` in the body is
  informational (`^[A-Z_]{1,40}$`). Resuming a submitted attempt is 409 `ATTEMPT_NOT_ACTIVE`, an expired one 409
  `EXAM_TIME_EXPIRED` (finalized first).
- **Same session id never counts.** Refreshing a page (same `sessionStorage` id) or a second call with the active
  id is `CONTINUED`. A replaced window that resumes again with its old id ("Use this window") is a real
  resume: its session row is reactivated (`REPLACED` → `ACTIVE`), the count goes up and the other one is replaced.
- **Heartbeat** is written by every runner request that passes the session check (including `GET /questions` and
  `GET /status`), only while the attempt is `IN_PROGRESS`. Finalizing an attempt ends its active session
  (`ENDED`, no event). A finished attempt answers `GET /questions|status` to any header.
- **Policy source of attempts started earlier**: no stored policy means the built-in defaults (max 5) apply when
  they resume. Template `resumePolicy`: omitted on create = none, omitted on update = unchanged, `null` clears;
  the template response always has `resumePolicy` (`null` when none). A published version is locked by the
  existing rules (409 `EXAM_TEMPLATE_LOCKED`); a new version copies the policy. Template updates audit the
  policy as `metadata.resumePolicy` (JSON text) on `exam-templates.template.updated`; resumes audit
  `exam-attempts.resumed`, refusals `exam-attempts.resume.refused`.
- **`support.contact`**: no such key exists in the settings catalog. The server still reads it if an administrator
  stored it through the settings API (any non-empty string up to 200 characters) and adds it as `details
  [{ field: "supportContact", issue }]` on `MAX_RESUMES_EXCEEDED` / `RESUME_NOT_ALLOWED`; otherwise no details.
- **Event cap.** The 200-event cap counts every event of the attempt, but only client events are dropped by it;
  `SESSION_STARTED` / `SESSION_ENDED` / `EXAM_RESUMED` are always written. A dropped event (cap or outage dedup)
  is 202 `{ recorded: false }`.
- **Header validation.** A malformed `X-Exam-Session-Id` is 400 `VALIDATION_FAILED`; a missing one is only an error
  (409 `SESSION_REPLACED`) once the attempt has a session.
