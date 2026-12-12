# Next-level eligibility (Level 1 → Level 2 → Level 3): automatic eligibility, invitation, start (Student/Admin/System)

Extends [exam-eligibility-api.md](exam-eligibility-api.md), [exam-evaluation-api.md](exam-evaluation-api.md),
[exam-runner-api.md](exam-runner-api.md), [exam-scheduling-api.md](exam-scheduling-api.md). Shared contract for
backend AND frontend. Envelopes `{ data }`/`{ error }`, session cookie, UUIDs, UTC `Z`. **No new exam engine**: the Level 2
exam uses the same start/runner/recovery/submission/proctoring/evaluation code with its own exam row and template.
Nothing is Level-1 specific: levels are `exam_levels.sequence` rows; "next level" is sequence + 1 (or the template's
`scoring_config.qualification.nextLevel` override). Level 3 (sequence ≥ 3) stays in-person: eligibility and invitation are
created for it too, but the online start remains refused (existing rule).

## Decisions (confirm with the business)

1. **Eligibility record** `exam_level_eligibilities` (id, organization_id, student_id → student_profiles.user_id,
   source_exam_id, source_attempt_id, source_level_id, target_exam_id (not null), target_level_id, status `PENDING |
   ELIGIBLE | NOT_ELIGIBLE | EXPIRED | USED`, origin `QUALIFICATION | ADMIN`, qualified_at, published_at, expires_at,
   notified_at, reason varchar(500) (admin grants/revokes), created_by, created_at, updated_at; **unique (student_id,
   target_exam_id)**; index (target_exam_id, status), (student_id)). `EXPIRED` is **derived** on read when `expires_at`
   has passed (status stays ELIGIBLE in the row); `expires_at` defaults to the target exam's `ends_at` (null if none).
   `PENDING` = qualified but the target exam's fee/registration is not settled yet is **not** used: payment is a start
   check (decision 6); `PENDING` is reserved for an admin-created hold and treated as not eligible. `NOT_ELIGIBLE` is set by
   an admin revoke. `USED`: set when the student's completed attempts of the target exam reach `exams.max_attempts` (done in
   the finalize transaction), otherwise the eligibility stays ELIGIBLE (re-attempts keep working).
2. **`processLevelQualification(attemptId)`** (idempotent service, in a new module `level-eligibility`). Input: a
   source attempt. It proceeds only when the attempt has an **active COMPLETED evaluation** with
   `qualification_status = 'QUALIFIED'` **and** its `results` row is `PUBLISHED` (the stored qualification, never a score
   threshold). Target exams = exams of the same organization and category, whose level is the next level (see above),
   status `PUBLISHED`, not past `ends_at`, not CANCELLED/ARCHIVED (all matching exams, normally one). For each, `insert …
   on conflict (student_id, target_exam_id) do nothing` (status ELIGIBLE, origin QUALIFICATION, qualified_at = the
   evaluation's `evaluated_at`, published_at = result `published_at`), then, only for rows actually inserted: ensure the
   student's `exam_registrations` row for the target exam (insert `CONFIRMED` when the exam's `fee_amount` is 0/null, else
   `PENDING_PAYMENT`; never touch an existing row; copy school_id, organization_id) and create the notification (decision 5).
   A second run changes nothing. It never touches NOT_ELIGIBLE/ADMIN rows.
3. **Triggers** (all call the same idempotent code): (a) **results publication** (`POST …/results/publish` of
   exam-evaluation): after the publish statement commits (outside its transaction), process every newly PUBLISHED
   QUALIFIED result of the exam in batches of 200, failures logged and retried by (c); (b) **a target exam becomes visible**:
   when an exam is published/created PUBLISHED (the exam-scheduling publish/update path) run `syncEligibilityForExam(examId)`
   for all PUBLISHED QUALIFIED results of the previous level in that category; (c) a background sweep job every 5 minutes
   `processPendingQualifications` for PUBLISHED QUALIFIED results without an eligibility row for an active target exam
   (self-healing for failures and for results published before this feature), plus (d) lazily at start/eligibility
   check (decision 4). Also after a **re-evaluation** that changes a published result's qualification: newly QUALIFIED →
   process; newly NOT_QUALIFIED → eligibilities with origin QUALIFICATION of that source attempt that are not USED become
   `NOT_ELIGIBLE` (audited; students with a started target attempt keep it).
4. **Start/eligibility checks.** For an exam whose level sequence ≥ 2 the existing `levelProgression` check becomes: the
   student has an `ELIGIBLE`, unexpired eligibility row for **this exam** (code `LEVEL_NOT_QUALIFIED` "You must qualify
   Level N-1 before starting Level N." when none; `ELIGIBILITY_EXPIRED` "Your eligibility for this exam has expired.";
   `ELIGIBILITY_REVOKED` "Your eligibility for this exam was withdrawn. Please contact the organizer.") **and** the
   student's category/organization match (existing checks). If there is no row yet but the student has a published QUALIFIED
   Level N-1 result, run `processLevelQualification` for it first (self-healing) and re-read. The existing
   `LEVEL_RESULT_PENDING` message is kept when a previous-level result exists but is not published. Admin-origin rows
   satisfy the check without a source result. Level 1 (sequence 1) is unchanged. All other checks (registration, fee,
   category, schedule+slot, consent, previous attempts, in-person) stay as they are.
5. **Notification.** On eligibility creation (decision 2): an in-app notification through the existing
   student notification mechanism (type `LEVEL_ELIGIBILITY_CREATED`; for Level 2 also exposed as
   `LEVEL_2_ELIGIBILITY_CREATED` in `data.eventType`; title "You have qualified for Level N", body with the exam name,
   date, time window in the organization time zone, duration, "Complete the system compatibility check before starting.",
   link `/app/student/level-2` (or `/app/student/exams/:examId` for other levels), reference = eligibility id) and an
   asynchronous templated email through `EmailNotificationQueue.enqueue` with event type `LEVEL_ELIGIBILITY` (new seeded
   default template; placeholders studentName, levelName, examName, examDate, examTime, durationMinutes, link), idempotency
   key `LEVEL_ELIGIBILITY:{eligibilityId}`; both inside the creation transaction; `notified_at` set. Repeated processing
   sends nothing again. Follow the existing `exam-scheduling.notifier.ts` and `student-notifications` code.
6. **Payment/access (configuration driven, no hardcoding).** Existing rule: `registrationFee` check (Level 1
   registration payment) stays for every level. New check key **`examFee`** in the eligibility checks (render every key):
   passes when `exams.fee_amount` is null/0 ("No exam fee is due.") or the student has a verified `EXAM_FEE` payment
   (`SUCCEEDED`/`PARTIALLY_REFUNDED`) linked to their registration for this exam ("Exam fee is paid."); otherwise
   `EXAM_FEE_UNPAID` "The exam fee must be paid before starting this exam." The existing re-attempt fee logic keeps its
   own rule (fee for attempts after the first); for the **first** attempt this check applies only when the exam's
   level sequence ≥ 2 **and** the new exam flag `exams.fee_required_for_first_attempt` (boolean, default false; set by the
   exam admin) is true, so Level 1 and existing exams behave as before. The registration row created at eligibility is
   `CONFIRMED` when the flag is false or the fee is 0; else `PENDING_PAYMENT` and becomes CONFIRMED by the existing
   payment confirmation. Investigate whether the student payment flow can initiate an `EXAM_FEE` payment for a
   registration; if it can, reuse it, otherwise do **not** build payment initiation here: the check fails with the message and the
   invitation shows "Payment required" (document the gap).
7. **Attempt snapshot.** At start, besides the question snapshot, store `exam_attempts.rules_snapshot jsonb` (strict
   shape): `{ templateVersionId, templateVersionNumber, durationMinutes, navigationMode, negativeMarking: { enabled,
   marks }, overallPassPercentage, progression: { type, value }, scoringConfig (or null), proctoringPolicy, resumePolicy,
   answerKeyVersion, questionPool: { selectionMode: "RANDOM", sections: [ { position, name, questionCount,
   marksPerQuestion, topics, difficulty counts } ] }, capturedAt }`. The runner, proctoring evaluation and **the
   evaluation engine read these rules from the snapshot** (fall back to the live template only when the snapshot is null, i.e.
   attempts created before this change); later template edits never change a running or finished attempt. The question pool
   selection stays as already built (template sections, random, approved questions of the exam's category and level; the
   ticket's "ADVANCED" difficulty does not exist in the data model: only EASY/MEDIUM/HARD; no new value is added).
8. **`GET /api/v1/student/exams/level-2`** (STUDENT, `exams:read`; `Cache-Control: private, no-store`; route registered
   **before** `/:examId` routes). Returns the invitation for the **target level = sequence 2** (generic internal service
   `invitationForLevel(sequence)` reusable later). `data`:
   `{ "eligible": true, "status": "ELIGIBLE", "level": "LEVEL_2", "levelName": "Level 2", "eligibilityId", "qualifiedAt",
   "expiresAt", "exam": { "examId", "level", "levelName", "name", "status": "SCHEDULED" | "OPEN" | "CLOSED" | "CANCELLED",
   "startAt", "endAt", "durationMinutes", "mode": "ONLINE", "slot": { slotId, startsAt, endsAt, label } | null,
   "feeAmount": "0.00", "feeRequired": false, "feePaid": true, "registrationStatus": "CONFIRMED" | "PENDING_PAYMENT" |
   null, "needsSlot": false }, "eligibility": <the same data as GET /:examId/eligibility> }` (`status` of the exam is derived
   from the window: before start SCHEDULED, inside OPEN, after CLOSED). Not eligible: `{ "eligible": false, "reason":
   "LEVEL_1_NOT_QUALIFIED" | "LEVEL_1_RESULT_PENDING" | "NO_LEVEL_1_RESULT" | "NO_EXAM_SCHEDULED" | "ELIGIBILITY_EXPIRED" |
   "ELIGIBILITY_REVOKED", "message": string }` (reason names use the *previous level's* number via the level sequence, but the
   Level 2 route returns exactly these literals). Uses the student's own data only; never leaks other students.
   Role/guard: other roles 403.
9. **Instructions** `GET /student/exams/:examId/instructions`: unchanged shape plus `resumePolicy { enabled, maxResumes,
   allowNewTabResume, allowBrowserRestart }` and `proctoring { enabled, summary, policy: { maxViolations } }` read from the
   template/org policies that will be captured (no violation internals beyond the limit), and `fullscreenRequired`
   (boolean, same as the requirement). Everything else already exists.
10. **Start** `POST /student/exams/:examId/start`: body gains optional `consentId` and `systemCheckId` (strings). If sent
    they must belong to the student and the exam (consent row id / system check session id) and the system check must not be
    `FAILED`, else 400 `VALIDATION_FAILED`/403 `EXAM_NOT_ELIGIBLE`; they remain optional (consent is still required through the
    stored consent; system check stays advisory, **except** when the exam's requirements make the check mandatory: not built).
    Errors and the 403 `EXAM_NOT_ELIGIBLE` details are those of the eligibility contract, now including `EXAM_FEE` and
    `LEVEL_PROGRESSION` reasons. Attempt creation is the shared path (question snapshot + rules snapshot).
11. **Admin management** (`ORGANIZATION_ADMIN`, `PORTAL_ADMIN`, permission `exams:manage`, same organization else 404):
    `GET /api/v1/admin/exams/:examId/eligibility?status&search&page&pageSize` (items: studentId, name, email,
    school, status (derived), origin, sourceExam, sourceAttemptId, qualifiedAt, expiresAt, usedAttempts); `POST …/eligibility`
    body `{ studentId, reason (5..500), expiresAt? }` grants an exceptional eligibility (origin ADMIN, requires the student's
    category to match the exam; creates registration + notification like decision 2; 409 `ALREADY_ELIGIBLE` when ELIGIBLE;
    re-activates a NOT_ELIGIBLE/EXPIRED row); `POST …/eligibility/:eligibilityId/revoke` body `{ reason }` (→ NOT_ELIGIBLE,
    409 when USED); `POST …/eligibility/sync` runs `syncEligibilityForExam` (202/200 `{ created, alreadyEligible }`). Every change
    audited (`level-eligibility.granted | revoked | created | expired-extended`, with actor, reason, before/after).
12. **Evaluation/qualification chain.** No change to the engine other than reading the attempt's rules snapshot. Level 2
    qualification (`nextLevel`) feeds `processLevelQualification` again after publication, creating Level 3 eligibility when
    a Level 3 exam exists. The `nextLevel` code and eligibility never come from hardcoded level names.
13. **Backfill / migration.** Migration `202612160001_level_eligibility`: table + indexes, `exams.fee_required_for_first_attempt`,
    `exam_attempts.rules_snapshot jsonb`, email event type + default template (follow the existing mechanism), notification type
    if constrained. No data backfill (the sweep job and lazy path create rows).

## Frontend (binding)

- **Student "Level 2" page** `/app/student/level-2` (new feature `student-level-2`, access `exams:read` student): calls
  `GET /student/exams/level-2`; states: not eligible with the reason message (friendly, e.g. "Complete and pass Level 1 to
  unlock Level 2", "Your Level 1 result is not published yet", "No Level 2 exam is scheduled yet"); eligible: congratulations
  header, exam card (name, date, time window in the local display of the server time zone, duration, mode, status badge
  Scheduled/Open/Closed, countdown until start while SCHEDULED, slot when set, fee notice and "Payment required" state when the fee
  is unpaid, "Select your slot" link to the existing exam events page when `needsSlot`), important instructions summary,
  a checklist rendering `eligibility.checks` (every key), and the **Start Level 2 Exam** button which opens the existing
  exam start flow (`/app/student/exams/:examId`: instructions, system check, consent, start) and is disabled with the reason
  when the checks fail. Never assumes Level 2's sections/questions. The same page component is parameterized by level so Level 3
  can reuse it later.
- **Dashboard + notifications:** a "Level 2" invitation card on the student dashboard when eligible (links to the page) and the
  notification centre shows the in-app invitation with a working link (check how notifications render types/links).
- **Admin "Level eligibility" page** `/app/admin/exams/:examId/eligibility` (new feature, linked from the exam event details
  page next to Evaluation; `exams:manage` to act, `exams:read` to view): table with status filters/search/pagination, Sync button
  (shows created count), Grant exceptional eligibility dialog (student search by id/email, reason, optional expiry) and Revoke
  (confirm + reason); clear 409 messages.
- Exam player/runner/result pages are reused unchanged; the exam-templates admin UI already configures per-level templates.

## Not built

Payment initiation for `EXAM_FEE` unless the existing student payment flow already supports it, a mandatory system-check gate,
the "ADVANCED" difficulty value, multi-cycle eligibility windows, bulk admin import of eligibilities, eligibility reports.

## Changes during implementation

- **Notification type.** The in-app invitation uses the existing category `EXAM_SCHEDULE` (a new category
  would break the strict notification parsers of the frontend; the notification has no `type` field, so
  `LEVEL_2_ELIGIBILITY_CREATED` is not exposed). Link: `/app/student/level-2` for Level 2, else
  `/app/student/exams/:examId`. The email event is `LEVEL_ELIGIBILITY` (idempotency key
  `LEVEL_ELIGIBILITY:{eligibilityId}`), subject to the student's email preference. The email has no link: the
  configuration has no frontend base URL, so the template says "Sign in and open the exam from your
  student dashboard".
- **Eligibility checks.** A new check key **`examFee`** (field name `EXAM_FEE`) sits after `registration` in
  `checks`; clients must render every key. New codes: `EXAM_FEE_UNPAID`, `ELIGIBILITY_EXPIRED`,
  `ELIGIBILITY_REVOKED`. The instructions response gained `fullscreenRequired`, `resumePolicy` and
  `proctoring.policy.maxViolations` (null when the captured policy does not count violations); the
  consent response gained `consentId` (a UUID, what `start` accepts as `consentId`).
- **Start references.** An unknown or foreign `consentId` / `systemCheckId` is a 400 `VALIDATION_FAILED`
  (field `consentId` / `systemCheckId`); a `FAILED` system check is a 403 `EXAM_NOT_ELIGIBLE` with the
  detail field `SYSTEM_CHECK`. Both stay optional.
- **Self-healing writes on a read.** `GET /eligibility` and `GET /instructions` (through the shared
  `gather`) create a missing eligibility for a student entitled to it (idempotent); inside `POST /start`
  it is created in the start transaction.
- **Revocation.** A re-evaluation (after the job commits) and a finished ranking run reconcile the
  eligibilities: only an active evaluation that is explicitly `NOT_QUALIFIED` withdraws an eligibility
  (never `PENDING_RANKING`), and an eligibility whose target exam the student already has an attempt at
  is kept. The five-minute sweep (`level-eligibility-sweep`) also withdraws stale eligibilities.
- **Evaluation reads the snapshot.** The evaluation job takes the scoring configuration, the pass
  percentage, the section minimum scores and the progression rule from `exam_attempts.rules_snapshot`
  (fallback: the live template for attempts without one). The exam-level ranking run still reads the exam's
  current template for tie-breakers and rank/percentile progression (a published template version cannot
  change, so this is the same version unless the exam is relinked). The runner reads the navigation mode
  from the snapshot; the resume and proctoring policies were already captured per attempt.
- **Expiry.** `expires_at` is the target exam's `ends_at` at the time the eligibility is created; it is not
  moved when the exam is rescheduled (an administrator can grant again with a new expiry).
- **Exam fee payment.** No code creates an `EXAM_FEE` payment (the student payment flow only handles the
  registration fee), so an exam with `fee_required_for_first_attempt` stays blocked at `examFee` until such a
  payment exists: payment initiation is **not built**. No exam API sets `fee_amount` either; the flag is
  settable through `PATCH` of the exam configuration (`feeRequiredForFirstAttempt`) and returned in it.
- **Difficulty.** "ADVANCED" does not exist in the data model (EASY/MEDIUM/HARD); nothing was added.
- **Schedule hook.** Scheduling a draft exam (`POST /admin/exam-events/:id/schedule`) runs the sync after the
  commit; a failure is left to the sweep. Admin `POST …/eligibility/sync` runs it on demand.
