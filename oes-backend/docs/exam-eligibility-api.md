# Exam start eligibility: eligibility check, consent and start (Student)

Single source of truth for backend AND frontend. Routes are under `/api/v1/student/exams`, use
the standard `{ data }` / `{ error }` envelopes (camelCase, **not** the ticket's `success`
wrapper) and the session cookie. Role `STUDENT` with `attempts:take` (consent, start) or
`exams:read` (eligibility). `examId` is the UUID of an `exams` row (an "exam event"). The student
is always the session: no student id is ever sent. All instants are UTC ISO strings with `Z`.
Every check is **re-run on the server** by `POST /start`, whatever `GET /eligibility` said.

## Decisions (confirm with the business)

1. **What "paid" means.** `registrationFee` passes only when the student has a verified
   `payments` row with `purpose = 'REGISTRATION_FEE'` and `status` in `SUCCEEDED`,
   `PARTIALLY_REFUNDED` (never `CREATED`, `PENDING`, `FAILED`, `CANCELLED`, `REFUNDED`).
   School-sponsored bulk allocations do not exist yet, so they are not considered. An account that
   was only marked ACTIVE by hand has no payment and fails this check.
2. **Registration for the exam** is a separate, extra check `registration` (the ticket lists six
   checks; clients must render every key of `checks`): the student needs an `exam_registrations`
   row for the exam with `status = 'CONFIRMED'`. No row: "You are not registered for this exam."
   `PENDING_PAYMENT`: "Your exam registration is not confirmed yet." `CANCELLED`: "Your exam
   registration was cancelled." An attempt needs this row (`exam_attempts.registration_id`).
3. **Category:** the student's `category_id` (with `category_status = 'ASSIGNED'`) must equal the
   exam's `category_id`. (Exams have one category today.)
4. **Level progression.** Levels are `exam_levels.sequence`. Sequence 1: no prerequisite.
   Sequence N > 1: the student needs a **QUALIFIED** result of level N-1, i.e. their latest
   `results` row for an exam of the previous level (same organization) with `outcome = 'PASS'`
   and a finalized status (`status = 'PUBLISHED'`; verify the allowed values in
   `ck_results_status`). A result that exists but is not finalized (still provisional) fails with
   "Your Level N-1 result has not been finalised yet." The template's rank/percentile progression
   criteria are **not** applied (they are stored only). **Level 3 (sequence ≥ 3) is in-person**:
   even for a qualified student `levelProgression` fails with "Level 3 is an in-person exam and
   cannot be started online." and `mode` is `IN_PERSON`; the online engine never starts it.
5. **Schedule.** Server time must be inside `[starts_at, ends_at]` and the exam `status` must be
   `PUBLISHED` (cancelled: "This exam has been cancelled."; other states: "This exam is not open
   for attempts."). If the exam has non-cancelled slots, the student's own registration slot
   (`exam_registrations.slot_id`) must be set, not cancelled, and the server time inside the
   slot's `[starts_at, ends_at]`; a student without a slot, or outside theirs, fails with "You are
   not scheduled for the current exam slot." Messages for before/after the window as in the
   ticket. The organization time zone (`PUBLIC_SITE_TIME_ZONE`) is used when a message shows a
   time.
6. **Consent.** A row in the new table `exam_consents` for (student, exam, consent version).
   The current version is the constant `EXAM_CONSENT_VERSION = '1'` (system setting
   `exams.consent-version` may override it later). `POST /start` requires that row (and
   `consentConfirmed: true` in the body, which alone is never enough). The accepted time is the
   server's, and the IP is stored.
7. **Previous attempts.** Count the student's attempts of the exam by status: `SUBMITTED`,
   `AUTO_SUBMITTED`, `DISQUALIFIED` are **completed**; an `IN_PROGRESS` attempt whose
   `expires_at` has passed is closed by the server (`AUTO_SUBMITTED`) first and then counts as
   completed; `ABANDONED` does not count. An `IN_PROGRESS` attempt that is still running is
   **resumed**: `POST /start` returns it (200, `resumed: true`) and creates nothing. Otherwise
   another attempt is allowed only while `completed < exams.max_attempts`; the re-attempt (when
   `completed ≥ 1`) also needs, when `exams.fee_amount > 0`, a verified `EXAM_FEE` payment of this
   registration paid **after** the latest completed attempt was submitted
   ("The re-attempt fee must be paid before starting another attempt."), and the schedule check
   (window) must pass. The cooldown settings (`reattempts.*`) are not applied.
8. **Attempt creation.** One transaction under an advisory lock per (student, exam): re-check
   everything, then insert `exam_attempts` with `attempt_number = completed + 1`,
   `status IN_PROGRESS`, server `started_at`, `expires_at = least(now + duration_minutes, exam
ends_at, slot ends_at)`, `ip`, `user_agent`. The existing unique index
   `uq_exam_attempts_one_in_progress` is the database guard. `question_order` stays null (the exam
   engine is not built: this ticket ends at attempt creation).

## GET `/student/exams/:examId/eligibility`

```json
{
  "data": {
    "eligible": false,
    "examId": "uuid",
    "examName": "Level 1 Junior 2027",
    "level": "LEVEL_1",
    "levelName": "Level 1",
    "mode": "ONLINE",
    "consentVersion": "1",
    "serverTime": "2026-10-30T09:00:00Z",
    "attempt": { "number": 1, "used": 0, "max": 1, "existing": null },
    "checks": {
      "registrationFee": { "passed": true, "code": null, "message": "Registration fee is paid." },
      "registration": {
        "passed": true,
        "code": null,
        "message": "You are registered for this exam."
      },
      "category": { "passed": true, "code": null, "message": "Student category matches the exam." },
      "levelProgression": {
        "passed": false,
        "code": "LEVEL_NOT_QUALIFIED",
        "message": "You must qualify Level 1 before starting Level 2."
      },
      "schedule": {
        "passed": true,
        "code": null,
        "message": "Exam is currently within the scheduled window."
      },
      "consent": { "passed": true, "code": null, "message": "Exam consent has been recorded." },
      "previousAttempt": { "passed": true, "code": null, "message": "No completed attempt exists." }
    }
  }
}
```

- `level` is the level's `code` upper-cased with spaces and dashes as `_` (e.g. `LEVEL_1`);
  `mode` is `IN_PERSON` for sequence ≥ 3, else `ONLINE`.
- `attempt.used` = completed attempts, `attempt.max` = `exams.max_attempts`, `attempt.number` =
  the number the next attempt would get; `attempt.existing` = `{ attemptId, status:
'IN_PROGRESS', startedAt, expiresAt }` when a running attempt exists (then `previousAttempt`
  passes with "You have an attempt in progress. You can resume it.").
- `eligible` is true only when **every** check passed. A re-attempt that is allowed passes
  `previousAttempt` with "A re-attempt is available for this exam."
- `code` values: `FEE_UNPAID`, `NOT_REGISTERED`, `REGISTRATION_PENDING`, `REGISTRATION_CANCELLED`,
  `CATEGORY_MISMATCH`, `LEVEL_NOT_QUALIFIED`, `LEVEL_RESULT_PENDING`, `IN_PERSON_EXAM`,
  `EXAM_NOT_OPEN`, `EXAM_CANCELLED`, `BEFORE_WINDOW`, `AFTER_WINDOW`, `WRONG_SLOT`,
  `CONSENT_MISSING`, `ATTEMPT_COMPLETED`, `REATTEMPT_FEE_UNPAID`.
- Failure messages are exactly the ticket's where it gives one (registration fee, category,
  level 2 and 3, before/after the window, wrong slot, consent, already completed); the rest are
  in this document. Messages never mention internals.
- 404 for an exam that does not exist, is another organization's, or is a DRAFT (a student never
  learns that a draft exists). It always returns 200 with `eligible: false` otherwise, never 403.
  Not cached (`Cache-Control: private, no-store`).

## POST `/student/exams/:examId/consent`

Body `{ "consentAccepted": true }` (strict; `false` or anything else is 400 `VALIDATION_FAILED`).
Needs the exam to be visible to the student as above and in the student's category (otherwise
403 `NOT_ELIGIBLE`-style `FORBIDDEN`; 404 for an unknown exam). Stores student, exam, consent
version, server `accepted_at`, IP. Idempotent: repeating it for the same version returns the
existing record. `200 { "data": { "consentRecorded": true, "consentVersion": "1", "acceptedAt":
"…Z" } }`. Audited (`exam-attempts.consent.recorded`).

## POST `/student/exams/:examId/start`

Body `{ "consentConfirmed": true }` (strict; anything else is 400).

- **201** a new attempt: `{ "data": { "attemptId", "examId", "level", "status": "IN_PROGRESS",
"startedAt", "expiresAt", "attemptNumber", "resumed": false } }`.
- **200** the running attempt again, same shape with `"resumed": true`.
- **403 `EXAM_NOT_ELIGIBLE`**: `error.message` "Student is not eligible to start this exam." and
  `error.details` = one entry per failed check: `field` = the check name in UPPER_SNAKE
  (`REGISTRATION_FEE`, `REGISTRATION`, `CATEGORY`, `LEVEL_PROGRESSION`, `SCHEDULE`, `CONSENT`,
  `PREVIOUS_ATTEMPT`), `issue` = its message. Nothing is created. Each refusal is audited
  (`exam-attempts.start.refused`, with the failed check codes) and no internal detail is returned.
- 404 unknown/draft exam, 401 no session, 403 `FORBIDDEN` for a non-student.
- Two simultaneous starts create exactly one attempt (the second returns it, `resumed: true`).

## Storage

Migration `…_exam_consents`: `exam_consents` (id, organization_id, student_id → student_profiles,
exam_id → exams, consent_version, accepted_at, ip, created_at; unique (student_id, exam_id,
consent_version)); indexes for the checks: `exam_attempts (student_id, exam_id, status)`,
`results (student_id, exam_id)`, `payments (student_id, purpose, status)` if not present.

## Not built

The exam runner itself (questions, answering, submitting, scoring of official exams), automatic
closing of expired attempts by a background job (only done lazily here), school-sponsored bulk
payment allocations, applying rank/percentile progression criteria, re-attempt cooldowns,
and the consent text editor (the wording is shown by the frontend).

## Changes during implementation

- **Consent version.** The declaration version is now `"1.0"` (see
  [exam-instructions-api.md](exam-instructions-api.md)); every `"1"` above (the eligibility
  response's `consentVersion`, `exam_consents.consent_version`) is `"1.0"`. The consent response
  also carries `recordedAt` (same instant as `acceptedAt`).
- **Re-attempt number.** The next attempt number is `max(highest existing attempt number,
completed attempts) + 1`, not `completed + 1`, so an abandoned attempt's number is never
  reused. `attempt.number` in the eligibility response follows this.
- **Schedule message with slots.** When the exam has slots and the student is inside their own,
  the passed message is "Exam is currently within your scheduled slot." (the contract only gave
  the window wording).
- **No extra route limiter.** `consent` and `start` rely on the application-wide rate limit (the
  per-route limiter I first added made suites flaky and added nothing: both calls are
  authenticated and idempotent).
- **Closing expired attempts** happens in `start` only (inside its transaction, whether or not
  the start is allowed); `GET /eligibility` only counts them as completed and writes nothing.
- **403 on consent** for a student of another category is `NOT_ELIGIBLE` (the code the
  scheduling module already had) with the category message.
