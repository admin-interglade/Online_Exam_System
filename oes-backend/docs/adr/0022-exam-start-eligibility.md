# 0022. Exam start eligibility: server-side checks repeated on start, consent, advisory system check

- Status: Proposed (2026-12-11). The rules marked "to confirm" in
  [exam-eligibility-api.md](../exam-eligibility-api.md) and
  [exam-instructions-api.md](../exam-instructions-api.md) await product sign-off.
- Context: before an exam attempt is created the system must know the student may sit it:
  registration fee paid, category, level progression, schedule or slot, consent, and previous
  attempts. The student also reads the exam instructions, accepts a declaration and runs a
  browser system check first.

## Context

An `exam_attempts` row (with `registration_id`, `expires_at` and a unique "one in progress per
student and exam" index) already existed, but nothing decided who may create one. Checks done by
the screen are only a convenience: a student can call the API directly, the state can change
between loading the page and clicking Start, and two clicks can race.

## Decision

1. **One set of pure rules** (`exam-attempts.rules.ts`) produces every check with a
   user-friendly message and a machine code. `GET /eligibility` shows them; `POST /start` runs
   the very same function again, inside a transaction, before creating anything. The response of
   the GET is never trusted by the start.
2. **Everything is read from the database**: payments (a verified `REGISTRATION_FEE` payment in
   `SUCCEEDED` or `PARTIALLY_REFUNDED`, nothing else), the student's category, the latest
   finalized result of the prerequisite level (`results.status = PUBLISHED` and outcome `PASS`),
   server time against the exam window and the student's own slot, the stored consent, and the
   attempt history. No client value is accepted for any of them.
3. **Level 3 is in person.** Sequence 3 and above never start online, even for a qualified
   student.
4. **Concurrency.** `start` takes a transaction-scoped advisory lock per (student, exam), then
   locks and re-reads the attempts. The unique index `uq_exam_attempts_one_in_progress` stays the
   database guard. A running attempt is returned (resume), never duplicated.
5. **Deadlines are the server's.** `startedAt` is the server time and `expiresAt` is the least of
   start plus duration, the exam window end and the student's slot end. An in-progress attempt
   past its deadline is closed (`AUTO_SUBMITTED`) lazily by the next start and counts as
   completed.
6. **Consent is a stored record**, not a flag: `exam_consents` per student, exam and declaration
   version, with the server's time and the IP. `consentConfirmed: true` in the start body is
   required but never sufficient. The declaration text belongs to its version (`1.0`); a client
   that accepts an older version gets 409 and must reload.
7. **The system check is advisory.** The browser measures; the server only stores what was
   reported (`exam_system_checks`, idempotent per check session, 30 runs per exam per hour) and
   computes an overall status. It is never used to authorize and `start` does not need it. The
   requirements it checks against come from the server (code defaults, optionally overridden per
   organization by the system setting `exams.system-requirements`), never from frontend
   constants. Two small public endpoints (`/system/health/connectivity`, `/payload`) give the
   browser something to time; they reveal nothing about the infrastructure and share one rate
   limit.
8. **Failed starts are audited** (`exam-attempts.start.refused`, with the failed check codes) and
   answered with 403 `EXAM_NOT_ELIGIBLE` listing every failed check; no internal detail leaves
   the server.

## Consequences

- The exam runner (questions, answering, submitting, scoring) is a separate piece: this decision
  ends at attempt creation. Until it exists a started attempt only expires.
- An account marked ACTIVE by hand but without a registration payment fails the fee check.
- Expired in-progress attempts are closed only when the student touches the exam again; a
  background job can do it eagerly later.
- Rank and percentile progression criteria of a template are not applied: qualification is the
  published PASS result of the previous level.
- Re-attempt cooldowns (`reattempts.*` settings) and school-sponsored bulk payment allocations are
  not considered yet.
