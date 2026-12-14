# Taking the exam: questions, answers, timer, navigation, proctor events, submit (Student)

Single source of truth for backend AND frontend. Extends [exam-eligibility-api.md](exam-eligibility-api.md)
and [exam-instructions-api.md](exam-instructions-api.md) (same envelopes `{ data }` / `{ error }`, camelCase,
session cookie, UUID ids, UTC `Z` instants; **not** the ticket's `success` wrapper or Bearer token).
Routes are under `/api/v1/student/exam-attempts/:attemptId`. Role `STUDENT`, permission `attempts:take`.
The student is always the session. An attempt that is not the caller's, or does not exist, is
**404 `ATTEMPT_NOT_FOUND`** (never reveals another student's attempt). The server is the only authority on
time, order, navigation access, statuses and scoring; the client timer is display only.

## Decisions (confirm with the business)

1. **Questions are fixed when the attempt starts** (inside `POST /student/exams/:examId/start`, same
   transaction), stored in `exam_attempt_questions` (snapshot: order, section, marks, negative marks). A reload
   or a template edit never changes them. Source: (a) the exam's `exam_questions` rows when it has any
   (their `section` text groups them; none = one section "General"); else (b) the template version's sections
   (`template_version_id`): per section `question_count` random questions of the exam's category and level
   that are `is_active`, `review_status = 'APPROVED'`, of a supported type (SINGLE_CHOICE, TRUE_FALSE with
   exactly one correct option, NUMERIC with a numeric key), honouring `topics` (match `questions.topic`,
   case-insensitive, when the section lists any) and the easy/medium/hard counts when given, never reusing a
   question across sections. Marks = section `marks_per_question`; negative marks = template
   `negative_marks` when `negative_marking_enabled`, else 0. If a pool is too small the start fails
   **409 `EXAM_NOT_READY`** ("This exam is not ready yet. Please contact the organizer."), nothing is
   created. An exam with neither exam_questions nor a template also fails with `EXAM_NOT_READY`.
   Question order = section order, then the drawn random order; `exam_attempts.question_order` holds it.
   **Since ADR 0023** the composed paper (order and student-visible content) is an immutable
   `exam_paper_snapshots` row, usually pre-generated before the exam; the attempt keeps its
   `paper_snapshot_id`, and `GET /questions` reads stems and options from that snapshot (through
   Redis) instead of the live question tables. See [caching.md](caching.md) §5.
2. **Attempt statuses** are the existing DB values. The ticket's `TIME_EXPIRED` is the DB status
   `AUTO_SUBMITTED` (finalized by the server at the deadline). API `status`: `IN_PROGRESS | SUBMITTED |
   AUTO_SUBMITTED`. An expired attempt is finalized lazily by any call that touches it (and by the next
   `start`, already built). No background job.
3. **Timer.** `timerMode` is always `OVERALL` (section durations are not enforced). Deadline =
   `exam_attempts.expires_at` (already `least(now+duration, exam end, slot end)`). The server computes
   `remainingTimeSeconds = max(0, ceil(expires_at - now))`. Writes are accepted only while `now <
   expires_at` and status IN_PROGRESS, otherwise **409 `EXAM_TIME_EXPIRED`** (and the attempt is finalized).
4. **Navigation** (`navigationMode` from the template, else `FREE`). FREE: any section and question.
   SEQUENTIAL: sections are entered in order and **once the student moves on to the next section the
   earlier one is closed** (no going back; inside the current section anything goes). The server keeps the
   highest entered section in `exam_attempts.current_section_position`. In SEQUENTIAL, answers/review/navigate
   for a question outside the current section are **403 `SECTION_ACCESS_DENIED`**, and `GET /questions`
   returns questions of other sections as stubs (`accessible: false`, `questionText: null`, `options: []`,
   `answer: null`) so no future question leaks. Moving to the next section is `POST /navigate` to a
   question of section `current+1` (only that one; skipping ahead is denied).
5. **Palette status** is computed by the server from persisted rows only: `NOT_VISITED` (no
   `visited_at`, no answer, not marked), `NOT_ANSWERED` (visited, no answer, not marked), `ANSWERED`,
   `MARKED_FOR_REVIEW` (marked, no answer), `ANSWERED_MARKED_FOR_REVIEW`. "Visited" is recorded by
   `POST /navigate` (the client calls it whenever a question is shown) and by saving an answer or a review flag.
6. **Fullscreen** `fullscreenRequired` = the exam's requirement `fullscreen === 'REQUIRED'` (same merged
   requirements as the instructions endpoint; defaults to REQUIRED when `proctoring_enabled`). The server
   cannot see the browser, so it does **not** block answers when the client is not fullscreen; it only records
   the events the client reports. `FULLSCREEN_REQUIRED` is reserved and unused.
7. **Evaluation on finalize** (manual or automatic, once, in the same transaction): each answer row gets
   `is_correct` and `marks_awarded` (correct = question marks; wrong = `-negative_marks`; unanswered 0;
   numeric compared like the practice test; the score is floored at 0), a `results` row is inserted
   (`status = 'PROVISIONAL'`, outcome `PASS` when percentage ≥ the template's `overall_pass_percentage`,
   else the exam's `pass_marks` / `total_marks`, else 40%)
   ), plus `result_section_scores`. **The student sees no marks or outcome**: results are
   published by staff later (a provisional result also keeps level progression closed). Status page copy:
   "Your exam was submitted. Results will be published after review."
8. **Idempotency**: saving the same answer twice, repeating a review flag, and repeating `submit` are all
   safe; one `attempt_answers` row per (attempt, question) (upsert on the unique constraint).
9. **Never exposed**: correct options, answer keys, explanations, marks of other questions' keys, scoring.
   Marks and negative marks per question are not shown either (the instructions page already states them).

## Storage (migration `202612120001_exam_runner`)

- `exam_attempt_questions`: `attempt_id` → exam_attempts (cascade), `question_id` → questions, `position`
  (1-based across the exam, unique per attempt), `section_position`, `section_name varchar(100)`,
  `marks numeric(6,2)`, `negative_marks numeric(6,2)`, `visited_at timestamptz`, `created_at`;
  PK (attempt_id, question_id), unique (attempt_id, position), index (attempt_id, section_position).
- `exam_attempts`: add `current_section_position smallint not null default 1`, `last_activity_at
  timestamptz`, `submission_type text` (`MANUAL | AUTO | TIMEOUT`, null while running).
- Answers: existing `attempt_answers` (`selected_option_ids uuid[]`, `answer_text`, `numeric_answer`,
  `is_marked_for_review`, `answered_at`, `is_correct`, `marks_awarded`, `time_spent_seconds`).
- Proctor events: existing `proctoring_events` (type `FULLSCREEN_EXIT | TAB_SWITCH | WINDOW_BLUR |
  COPY_PASTE | CAMERA_DENIED | CAMERA_LOST | NETWORK_LOST | OTHER`; severity; `details` jsonb;
  `retention_until` from the `proctoring.retention` setting if present, else 90 days).

## GET `/questions` (load / reload / recovery)

`Cache-Control: private, no-store`. Verifies ownership, finalizes if expired. When the attempt is no longer
IN_PROGRESS it still answers 200 with `status` SUBMITTED/AUTO_SUBMITTED, `questions: []`, `sections: []`
(the page then shows the submitted state) — it never returns questions of a finished attempt.

```json
{ "data": {
  "attemptId": "uuid", "examId": "uuid", "examName": "Level 1 Junior 2027", "level": "LEVEL_1",
  "studentName": "Aniket Katore",
  "status": "IN_PROGRESS",
  "startedAt": "…Z", "expiresAt": "…Z", "serverTime": "…Z", "remainingTimeSeconds": 2680,
  "timerMode": "OVERALL", "navigationMode": "FREE", "currentSectionId": "section-1",
  "fullscreenRequired": true,
  "warningThresholdsSeconds": [600, 300, 60],
  "proctoring": { "enabled": true, "policyEnabled": true, "maxViolations": 5, "flagAfter": 3,
                  "action": "FLAG_FOR_REVIEW", "violationCount": 0 },
  "totals": { "questions": 35, "answered": 2, "markedForReview": 1, "notVisited": 30 },
  "sections": [ { "sectionId": "section-1", "name": "Arithmetic", "order": 1, "questionCount": 5,
                  "answeredCount": 2, "markedForReviewCount": 1, "accessible": true } ],
  "questions": [ {
    "questionId": "uuid", "sectionId": "section-1", "questionNumber": 1,
    "questionText": "…", "questionType": "SINGLE_CHOICE",
    "options": [ { "optionId": "uuid", "label": "A", "text": "…" } ],
    "answer": null, "status": "NOT_VISITED", "markedForReview": false, "accessible": true } ]
} }
```

- `questionNumber` is global (1..N). `answer` is `null` or `{ "optionId": "…" }` (single/true-false) or
  `{ "text": "12.5" }` (numeric). `options` are in fixed order with labels A, B, C… (TRUE_FALSE: two options;
  NUMERIC: `[]`). `questions` are ordered by `questionNumber`. `studentName` is the account's display name.
- `currentSectionId` = the section of `current_section_position` (SEQUENTIAL) or of the first question
  not yet answered (FREE; any value is fine, the client may open another).

## GET `/status` (timer sync, cheap)

`{ "data": { "attemptId", "status", "serverTime", "remainingTimeSeconds", "expiresAt", "submittedAt":
null | "…Z", "autoSubmitted": false, "totals": { "questions", "answered", "markedForReview", "notVisited" } } }`.
Finalizes an expired attempt first (so `status` flips to `AUTO_SUBMITTED` with `remainingTimeSeconds: 0`).
The client polls about every 30 s and after reconnecting.

## POST `/navigate`

Body `{ "questionId": "uuid" }` (strict). Validates the section access of decision 4, sets `visited_at` the
first time, and in SEQUENTIAL advances `current_section_position` when the question is in section
`current+1`. Response `data`: `{ "questionId", "status" (palette status), "currentSectionId",
"sectionChanged": false, "serverTime", "remainingTimeSeconds" }`. When `sectionChanged` is true the client
reloads `GET /questions` (the new section's content is now accessible). Errors: 404 `QUESTION_NOT_FOUND`
(not in this attempt), 403 `SECTION_ACCESS_DENIED`, 409 `ATTEMPT_NOT_ACTIVE | EXAM_TIME_EXPIRED |
EXAM_ALREADY_SUBMITTED`.

## PUT `/answers/:questionId`

Body (strict): `{ "answer": { "optionId": "uuid" } | { "optionIds": ["uuid"] } | { "text": "…" } | null,
"clientTimestamp": "…Z" (optional, informational only, never trusted) }`. `answer: null` clears the answer.
Validation: single-choice/true-false take exactly one `optionId` (or `optionIds` of length 1) that belongs
to the question; numeric takes `text` ≤ 40 chars parsing to a finite number (stored in `numeric_answer`
and `answer_text`); anything else is 400 `INVALID_ANSWER`. Saves/updates (upsert), sets `answered_at`
(null when cleared), marks the question visited, keeps the review flag. Response `data`: `{ "questionId",
"status", "markedForReview", "savedAt", "remainingTimeSeconds" }`. Errors as navigate plus 400
`INVALID_ANSWER`.

## PATCH `/questions/:questionId/review`

Body `{ "markedForReview": true|false }` (strict). Upserts the flag, keeps any answer, marks visited.
Response `{ "questionId", "markedForReview", "status" }`. Same errors as navigate.

## POST `/proctor-events`

The batch route `POST /proctor-events/batch`, the extra context fields (`questionId`,
`sectionId`, `snapshotRef`, `device`), the reviewer timeline and the log's retention are in
`proctoring-events-api.md`.

Body (strict) `{ "eventType", "eventId"?, "occurredAt": "…Z", "metadata"?: { ≤ 10 scalar values, ≤ 1 KB } }`.

`eventType`: `FULLSCREEN_EXIT | TAB_SWITCH | WINDOW_BLUR | COPY_PASTE | CAMERA_DENIED | CAMERA_LOST |
NETWORK_LOST | NETWORK_DISCONNECTED | NETWORK_RECONNECTED | OTHER | RIGHT_CLICK | KEYBOARD_SHORTCUT |
WINDOW_RESIZE | PAGE_RELOAD | MULTIPLE_DISPLAYS | AUDIO_ACTIVITY` (`EXAM_RESUMED`, `SESSION_STARTED`, `SESSION_ENDED` are
written by the server only, as are the snapshot detections `NO_FACE`, `MULTIPLE_FACES`,
`FACE_TURNED_AWAY` and `FACE_MISMATCH`: docs/exam-monitoring-api.md).

Metadata is checked per type. The new types reject other keys; the older types keep free-form metadata.

| Type | Metadata |
|---|---|
| `COPY_PASTE` | `action`: `copy` \| `cut` \| `paste` (other keys still allowed) |
| `RIGHT_CLICK` | none |
| `KEYBOARD_SHORTCUT` | `shortcut`: `COPY` \| `CUT` \| `PASTE` \| `PRINT` \| `SAVE` \| `VIEW_SOURCE` \| `DEVTOOLS` \| `PRINT_SCREEN` |
| `WINDOW_RESIZE` | `width`, `height`, `screenWidth`, `screenHeight`: numbers 0–100000 |
| `PAGE_RELOAD` | `navigationType`: `reload` \| `back_forward` \| `navigate` |
| `MULTIPLE_DISPLAYS` | `extended`: boolean |
| `AUDIO_ACTIVITY` | `durationSeconds`, `peakLevel` (0–100): numbers. A `WARNING` signal, never a violation (docs/exam-monitoring-api.md) |

`eventId` (`^[A-Za-z0-9_-]{8,64}$`, optional for older clients) is chosen by the browser once per event
and reused on every retry or offline replay. An `eventId` the attempt already has is not stored again
(200, `duplicate: true`). It is unique per attempt (`ux_proctoring_events_client_event`).

Ownership is checked, and events are accepted only while the attempt is IN_PROGRESS (a finished attempt
gets 409 `ATTEMPT_NOT_ACTIVE`). Times: the client's `occurredAt` is kept as sent in `client_occurred_at`;
`occurred_at` is that time clamped into `[started_at, now]`; `created_at` is the server's receipt time.

Violations are counted by the server from the stored events: `FULLSCREEN_EXIT`, `TAB_SWITCH`,
`COPY_PASTE`, `RIGHT_CLICK`, `KEYBOARD_SHORTCUT`, `CAMERA_DENIED`, `CAMERA_LOST`, `NO_FACE`,
`MULTIPLE_FACES`. Severity is `INFO` for WINDOW_BLUR, WINDOW_RESIZE and the network events, and `WARNING`
otherwise. A violation becomes `CRITICAL` (flagged for review) from the policy's `flagAfter`-th violation
on. `PAGE_RELOAD` and `MULTIPLE_DISPLAYS` are `WARNING` signals for the reviewer and never count as
violations. The policy's `action` applies at `maxViolations` (FORCE_SUBMIT ends the exam, see
docs/exam-submission-api.md). An attempt stores at most 200 events; further ones are accepted with 202
and dropped.

Response `data`: `{ "recorded", "duplicate", "violation", "violationCount", "maxViolations", "flagAfter",
"policyEnabled", "action": "WARN"|"FLAG_FOR_REVIEW"|"FORCE_SUBMIT", "severity": "INFO"|"WARNING"|"CRITICAL"|null,
"attemptStatus"?: "FORCED_SUBMITTED" }`. Status: 201 stored, 200 duplicate or forced submission, 202
dropped. `violationCount` includes this event. Events are audited only as a count at finalize
(`exam-attempts.proctor-flagged` when any is CRITICAL), not one by one.

The attempt payload (`GET /questions`) carries `proctoring: { enabled, policyEnabled, maxViolations,
flagAfter, action, violationCount }`, so a reloaded page shows the same count.

Browser limits. The page enforces only what a browser allows, and the docs say so:
- A right-click, and the copy, cut, paste, print, save and view-source shortcuts, are blocked in the exam
  page and reported.
- F12 and the developer-tools shortcuts are blocked where the browser lets the page see the keys. Opening
  developer tools from the browser menu cannot be blocked.
- PrintScreen cannot be blocked, because the operating system takes the screenshot. It is reported when
  the browser sees the key.
- `MULTIPLE_DISPLAYS` is reported only where `screen.isExtended` exists (Chromium browsers).
- A reload is reported on the next load of the page.

## POST `/submit`

Body `{ "submissionType": "MANUAL" | "AUTO" }` (strict; "AUTO" = the client timer reached zero). The
server decides the real type: past `expires_at` it is `AUTO_SUBMITTED` whatever was sent. Idempotent: an
already finished attempt returns 200 with the stored values and changes nothing. Response `data`:
`{ "attemptId", "status": "SUBMITTED"|"AUTO_SUBMITTED", "submittedAt", "autoSubmitted", "answeredCount",
"unansweredCount", "markedForReviewCount" }`. Locks the attempt, evaluates (decision 7), audits
`exam-attempts.submit.*` (see exam-submission-api.md). `submitted_at` = server time, capped at `expires_at`
for an automatic submission.

## Errors

`{ "error": { "code", "message", "details"? } }`: 404 `ATTEMPT_NOT_FOUND`, 404 `QUESTION_NOT_FOUND`,
409 `ATTEMPT_NOT_ACTIVE`, 409 `EXAM_TIME_EXPIRED`, 409 `EXAM_ALREADY_SUBMITTED` (a write to an attempt the student
submitted), 400 `INVALID_ANSWER`, 403 `SECTION_ACCESS_DENIED`, 409 `EXAM_NOT_READY` (at start), 401, 403
`FORBIDDEN` (non-student), 400 `VALIDATION_FAILED`. Messages never mention internals.

## Not built

Proctoring itself (camera streaming/snapshots, face checks), section timers, shuffle of options, exam
result publishing and a student result page (results are published by staff), a background auto-submit job
(lazy only), in-person Level 3, multiple-choice/short-text questions, rank/percentile.

## Changes during implementation

- **New error codes** (`app-error.ts`): `ATTEMPT_NOT_FOUND` 404, `QUESTION_NOT_FOUND` 404,
  `ATTEMPT_NOT_ACTIVE` 409, `EXAM_TIME_EXPIRED` 409, `EXAM_ALREADY_SUBMITTED` 409,
  `INVALID_ANSWER` 400, `SECTION_ACCESS_DENIED` 403, `EXAM_NOT_READY` 409.
- **Module** `exam-runner` (prefix `/student/exam-attempts`); the composition lives in
  `exam-runner.composer.ts` and is called by `POST /student/exams/:examId/start` in its transaction
  (a failure there rolls the attempt back). `exam_questions` are filtered by the same "eligible"
  bar as the template draw (active, APPROVED, supported type), so an unusable chosen question is
  skipped rather than failing the exam; the exam is not ready only when nothing usable is left.
- **Difficulty draws.** With easy/medium/hard counts the draws run in that order, the remainder
  of `question_count` is drawn from any difficulty, and the section is shuffled afterwards.
  Questions with `exam_level_id` null or equal to the exam's level are eligible.
- **Proctor severity.** `CRITICAL` counts FULLSCREEN_EXIT and TAB_SWITCH together (the third such
  event). Retention is the fixed 90 days: no `proctoring.retention` setting exists in the code.
  Events are not rejected on an exam without proctoring.
- **Proctor events after the deadline** answer `ATTEMPT_NOT_ACTIVE` (the attempt is finalized
  first), not `EXAM_TIME_EXPIRED`. Other writes after the deadline answer `EXAM_TIME_EXPIRED`
  (the finalize is committed), and later ones `EXAM_ALREADY_SUBMITTED`.
- **Submit** before the deadline: `SUBMITTED`, `submission_type` = the type sent (`MANUAL|AUTO`);
  after it: `AUTO_SUBMITTED`, `TIMEOUT`, `submitted_at = expires_at`. `answeredCount` counts rows
  with an answer; a result is written only when the total marks are above 0.
- **Not done:** `exam_attempts` of exams whose level sequence is 3 or more are simply never
  created (start refuses them), so the runner has no extra check for them.
- Migration `202612120001_exam_runner` is NOT applied to the shared database; run `npm run db:migrate`.
- Tests: `tests/integration/exam-runner.test.ts` (16), helper `tests/helpers/exam-questions.ts`;
  `exam-attempts.test.ts` seeds exam questions for every exam and covers `EXAM_NOT_READY`.

- **Scoring is asynchronous** (docs/exam-evaluation-api.md): decision 7 (evaluation on finalize) now runs in the evaluation worker; the answer rows get `is_correct` / `marks_awarded` there, the `results` row appears when the job completes and totals floor per section.
