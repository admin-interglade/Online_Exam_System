# Exam evaluation: async scoring, ranking, publication, re-evaluation (System, Admin, Student)

Extends [exam-runner-api.md](exam-runner-api.md) and [exam-submission-api.md](exam-submission-api.md). Shared
contract for backend AND frontend. Envelopes `{ data }`/`{ error }`, session cookie, UUID ids, UTC `Z`.
Admin routes under `/api/v1/admin/exams/:examId/...` (roles ORGANIZATION_ADMIN, PORTAL_ADMIN; permission
`results:publish` to change anything, `results:read` to look; always the exam's own organization, else 404).
Student route `GET /api/v1/student/exam-attempts/:attemptId/result` (`attempts:take`).

## Decisions (confirm with the business)

1. **Evaluation leaves the submit transaction.** `finalizeExamAttempt` no longer scores. In the same transaction it
   inserts one `exam_evaluation_jobs` row (`QUEUED`) for `(attempt, exams.answer_key_version)`; the old synchronous
   scoring/`results` insert/`result_section_scores` code in `exam-submission.ts` is removed (the scoring engine moves
   to the new evaluation module). Submission, receipt, email are unchanged and never wait for evaluation. DISQUALIFIED
   attempts are never queued.
2. **Jobs.** `exam_evaluation_jobs` (id, organization_id, attempt_id, exam_id, answer_key_version, kind `INITIAL |
   RE_EVALUATION`, priority smallint (re-evaluation lower than initial), status `QUEUED | PROCESSING | COMPLETED |
   FAILED | RETRYING | CANCELLED`, attempts int, max_attempts int (default 5), run_after timestamptz, locked_at,
   locked_by, last_error_code, last_error_message varchar(500), re_evaluation_id (nullable FK), created_at,
   completed_at). **Unique `(attempt_id, answer_key_version)`** (the idempotency key
   `EXAM_EVALUATION:{attemptId}:{answerKeyVersion}`; the insert is `on conflict do nothing`).
   `FAILED` is the dead-letter state: a job that failed `max_attempts` times. Backoff `run_after = now + min(2^attempts × 15
   s, 15 min)` with jitter; status `RETRYING` between tries. A `PROCESSING` job whose `locked_at` is older than 10 min is
   reclaimed by the retry sweep (`processExpiredEvaluationJobs`). Permanent failure writes an audit event
   `exam-evaluation.job.failed` and a row-level alert (below); the student is **never** marked FAIL because of it.
3. **Workers.** Background jobs (AppModule.jobs / polling worker, like the timeout worker): `evaluationWorkerJob`
   (claims `batchSize` jobs with `for update skip locked`, ordered by priority then `run_after`, each evaluated in its
   **own** transaction; concurrency = number of jobs processed in parallel inside one tick, setting
   `exam-evaluation.concurrency` default 4, `exam-evaluation.batch-size` default 25, tick every 5 s while there is work)
   and `processExpiredEvaluationJobs` (stuck/FAILED-retry sweep, every 60 s). Safe on several instances. Environment
   config (not per-organization): `EVALUATION_WORKER_CONCURRENCY`, `EVALUATION_WORKER_BATCH_SIZE`,
   `EVALUATION_WORKER_ENABLED` (default true; tests turn it off and call `processEvaluationJob()` /
   `processEvaluationBatch()` directly). Monitoring: a function `evaluationQueueStats(organizationId?)` →
   `{ queued, processing, retrying, failed, completed, oldestQueuedAgeSeconds, avgProcessingMs }` used by the admin
   status endpoint, plus structured log lines and a `warn` log when `failed > 0` or `oldestQueuedAgeSeconds > 600`.
4. **Scoring engine** (new module `exam-evaluation`, pure rules + repository + service). Strategy per question type
   (`QuestionEvaluator` registry): `SINGLE_CHOICE`, `TRUE_FALSE`, `NUMERIC` (numeric parsing/comparison as the
   practice test and the old runner scoring do) and `MULTIPLE_CHOICE` (strategy from `scoring_config.multipleChoice`:
   `ALL_OR_NOTHING | PARTIAL_MARKING`; **no default**: without it a MULTIPLE_CHOICE question scores 0 and is reported
   as `NOT_CONFIGURED` in the evaluation's `warnings`; question composition still draws only the three supported
   types). Unknown types → `UNSUPPORTED` warning, 0 marks. The engine returns per question `{ questionId, isCorrect|null,
   marksAwarded (positive marks earned), negativeMarks (deducted, ≥ 0), finalMarks }`. Unanswered → 0 (no negative).
5. **Marks and negative marking precedence (most specific wins):** the attempt snapshot row
   (`exam_attempt_questions.marks`, `negative_marks`; these already combine exam-level template negative marks and
   section marks at composition, and exam_questions overrides for fixed lists) is the effective rule. Then, per
   section, `scoring_config.sections[position]` may override `negativeMarks` and `marksPerQuestion`; a question's own
   override isn't needed beyond the snapshot. Precedence: snapshot question value → section override (when present, it
   replaces the snapshot value) → exam-level `negative_marks`. Document the exact order in code and tests.
   Final question marks are never above `marks`; a section or overall score below 0 is floored at 0 unless
   `scoring_config.allowNegativeScores` is true.
6. **Template scoring configuration** (new jsonb `scoring_config` on `exam_template_versions`, DRAFT-editable like
   `resume_policy`, validated, returned by the template API, null = defaults): `{ "scorePrecision": 2 (0..4),
   "percentagePrecision": 2 (0..4), "allowNegativeScores": false, "multipleChoice": null | "ALL_OR_NOTHING" |
   "PARTIAL_MARKING", "sectionMinimumPercentage": null | 0..100, "tieBreakers": [], "qualification": { "nextLevel":
   null | "LEVEL_2"-style level code }, "sections": [] }`. `tieBreakers` is an ordered list of `MORE_CORRECT |
   FEWER_INCORRECT | HIGHER_SECTION_SCORE (compares section scores in section order) | EARLIER_SUBMISSION`; empty =
   ties share the rank. Rounding happens **only** when storing section/total scores and percentage (question marks stay
   exact; `numeric` columns hold the precision); percentage is computed from the unrounded score.
7. **Pass/fail and qualification.** Mandatory criteria evaluated together: overall percentage ≥
   `overall_pass_percentage` (when null, the exam's `pass_marks/total_marks`, else 40, as today); every section's
   score ≥ its `minimum_score` (absolute marks, when set) and, when `sectionMinimumPercentage` is set, every section's
   percentage ≥ it. All pass → `result = PASS`, otherwise `FAIL`. **Qualification** (`QUALIFIED | NOT_QUALIFIED`):
   `PASS` and the template's progression rule: `NONE` → qualified; `RANK` → overall rank ≤ `progression_value`;
   `PERCENTILE` → percentile ≥ `progression_value` (these two can only be decided in the ranking stage, so until
   then `qualificationStatus` is `PENDING_RANKING`). `nextLevel` = `scoring_config.qualification.nextLevel` else the
   level with the next `exam_levels.sequence` in the organization (null when none, and Level 3 in-person stays as
   is); only set when QUALIFIED. Never hardcode level names.
8. **Evaluation records** (immutable once COMPLETED; a re-evaluation inserts a new version):
   - `exam_evaluations` (id, organization_id, attempt_id, exam_id, student_id, school_id, category_id,
     answer_key_version, evaluation_version int (1,2,… per attempt), status `PROCESSING | COMPLETED | FAILED`, is_active
     boolean (exactly one active COMPLETED per attempt: partial unique index), maximum_marks, score, percentage,
     correct_count, incorrect_count, unanswered_count, attempted_count, result `PASS|FAIL`, qualification_status,
     next_level_code, warnings jsonb, config_snapshot jsonb (the scoring rules used), evaluated_at, created_at;
     unique `(attempt_id, answer_key_version)`, unique `(attempt_id, evaluation_version)`).
   - `exam_evaluation_questions` (evaluation_id, question_id, position, section_position, question_type,
     student_answer jsonb (ids/text only), correct_answer_reference jsonb (the key as used), is_correct, marks_awarded,
     negative_marks, final_marks; PK (evaluation_id, question_id)); written in one multi-row insert.
   - `exam_evaluation_sections` (evaluation_id, section_position, section_name, maximum_marks, score, percentage,
     total, attempted, correct, incorrect, unanswered; PK (evaluation_id, section_position)).
   - `exam_evaluation_audit` (id, attempt_id, exam_id, re_evaluation_id, old_evaluation_version, new_evaluation_version,
     old/new score, old/new result, old/new qualification, answer_key_version, reason, performed_by (nullable = system),
     performed_at); append-only (trigger rejects update/delete).
   - The existing `results` row stays the **active projection** (one per attempt; `marks_obtained`, `percentage`,
     counts, `outcome`, `status`) updated in the evaluation transaction (keep `status` PROVISIONAL/PUBLISHED/WITHHELD
     rules: a re-evaluation of a PUBLISHED result updates the values and keeps it PUBLISHED, with the audit trail);
     `result_section_scores` rewritten from the active evaluation. `results.rank`/`percentile` are filled by ranking.
9. **Ranking** (`calculateExamRankings(examId)`, also a job). Population = for each student of the exam their **latest
   COMPLETED attempt's active evaluation** (DISQUALIFIED excluded, `result` any), counted only when **no initial
   evaluation job of the exam is QUEUED/PROCESSING/RETRYING** (otherwise the ranking job re-schedules itself, so rank and
   percentile are computed on the complete population; FAILED jobs are reported but do not block, they block
   publication instead, see 11). Ranking score = score DESC, then the template's tie-breakers; equal on all = shared rank
   (competition ranking 1,2,2,4). Computed in memory from one query, written in batches into `exam_rankings`
   (evaluation_id PK, exam_id, category_id, school_id, overall_rank, overall_total, category_rank, category_total,
   school_rank, school_total, percentile numeric(5,2), ranking_run_id, computed_at; indexes on (exam_id, overall_rank),
   (exam_id, category_id, category_rank), (exam_id, school_id, school_rank), (exam_id, score) via the evaluation) and
   projected into `results.rank` / `results.percentile`. Percentile = `100 × (count with score ≤ student's score) / total`,
   2 decimals, population = the whole exam (document `percentile_method: 'LTE_SHARE'` in the run row). `exam_ranking_runs`
   (id, exam_id, status `RUNNING|COMPLETED|FAILED`, population, started_at, completed_at, triggered_by `SYSTEM|ADMIN`).
   Rank/percentile-based qualification is finalized here (`PENDING_RANKING` → QUALIFIED/NOT_QUALIFIED, `next_level_code`).
   Triggered automatically after the last initial job of an exam completes (debounced: at most one run per 30 s per exam)
   and by the admin endpoint. Category = the student's category at the exam; school = the student's school at the time
   (`exam_evaluations.school_id`/`category_id` copied from the attempt/student when evaluated).
10. **Re-evaluation** `POST /admin/exams/:examId/re-evaluate` (`results:publish`). Body strict `{ "answerKeyVersion": int,
    "reason": string 5..500, "scope": "ALL_ATTEMPTS" | "AFFECTED_QUESTIONS", "questionIds"?: uuid[] (required for
    AFFECTED_QUESTIONS, ≤ 200) }`. `answerKeyVersion` must be **exactly `exams.answer_key_version + 1`** (409
    `ANSWER_KEY_VERSION_CONFLICT` with the current value otherwise): it is how the admin says "the keys stored now are
    version N". In one transaction: bumps `exams.answer_key_version` (new column, default 1), inserts a
    `exam_re_evaluations` row (id, exam_id, answer_key_version, reason, scope, question_ids, requested_by, requested_at,
    attempts_queued, status `QUEUED|PROCESSING|COMPLETED|FAILED`, completed_count, failed_count), queues one `RE_EVALUATION`
    job per eligible attempt (finished, not disqualified, has an active COMPLETED evaluation; for AFFECTED_QUESTIONS only
    attempts whose snapshot contains one of the questions), audit `exam-evaluation.re-evaluation.requested`. Response 202
    `data`: `{ reEvaluationId, examId, attemptsQueued, answerKeyVersion, status: "QUEUED" }`. A job creates evaluation version
    n+1 (`is_active` flips in the same transaction as the projection update; the previous evaluation stays, inactive), writes
    an `exam_evaluation_audit` row with old/new values, and after the last job of the re-evaluation the ranking is
    recomputed. Concurrent re-evaluations of one exam are refused (409 `RE_EVALUATION_IN_PROGRESS`) while one is not
    COMPLETED/FAILED. The corrected keys themselves are changed through the question APIs/DB before calling this; this
    endpoint only rescoring against whatever is stored now (documented). Old evaluations are immutable.
11. **Publication.** Student visibility is decided by `results.status`. New admin endpoints: `GET /admin/exams/:examId/
    evaluation` (`results:read`): `{ examId, answerKeyVersion, submittedAttempts, evaluation: { queued, processing, retrying,
    failed, completed }, ranking: { status, computedAt, population } | null, published: { count, publishedAt }, readyToPublish:
    boolean, blockers: string[], reEvaluations: [last 5], failedJobs: [ { jobId, attemptId, errorCode, errorMessage,
    attempts, lastAttemptAt } ] (max 50), queue: <evaluationQueueStats> }`; `POST .../evaluation/retry-failed` (re-queues
    FAILED jobs: status QUEUED, attempts 0; audit); `POST .../evaluation/rankings` (queue a ranking run now);
    `POST .../results/publish` **moved to the result review module** ([result-review-api.md](result-review-api.md)):
    `{ "confirm": true }` still publishes the whole exam now, but only after review (no attempt pending review), as a
    versioned publication with notifications; a refusal is now 409 `PUBLISH_VALIDATION_FAILED` (was
    `RESULTS_NOT_READY`) with the blockers in `details`. `readyToPublish`/`blockers` here also list a ranking that is
    QUEUED/RUNNING and rankings made stale by a review decision. Withheld and disqualified results are left out of
    the ranking population. A later re-evaluation of a published exam keeps results
    PUBLISHED but updates values (visible immediately; the audit and `evaluation_version` show it). Level progression
    (exam-attempts rules) keeps reading `results` PASS + PUBLISHED.
12. **Student result API** (superseded by [student-result-api.md](student-result-api.md): unpublished results are now 409 `RESULT_NOT_PUBLISHED`) `GET /student/exam-attempts/:attemptId/result` (own attempt; 404 otherwise; terminal attempts only,
    409 `ATTEMPT_NOT_ACTIVE` while running; `Cache-Control: private, no-store`). `data`:
    - not finished evaluating, or evaluated but not published: `{ attemptId, evaluationStatus: "PENDING" | "PROCESSING",
      message }` (QUEUED/RETRYING → PENDING; PROCESSING or evaluated-but-unpublished → PROCESSING: "Your exam is being
      evaluated. Please check again later."; never any score).
    - dead-lettered: `{ attemptId, evaluationStatus: "FAILED", message: "We could not complete the evaluation of your exam yet.
      Our team has been notified; you do not need to do anything." }` (never a fail result).
    - published: `{ attemptId, evaluationStatus: "COMPLETED", result: "PASS"|"FAIL", qualificationStatus:
      "QUALIFIED"|"NOT_QUALIFIED", score, maximumMarks, percentage, percentile, rank: { overall, category, school } (numbers or
      null), totals: { overall, category, school }, nextLevel (code|null, only when QUALIFIED), sections: [ { sectionId:
      "section-n", name, score, maximumMarks, percentage, correct, incorrect, unanswered } ], evaluationVersion, publishedAt }`.
    No correct answers or per-question details. `GET /questions` for a finished attempt (and the receipt `resultStatus`)
    now reflect this (`PENDING_REVIEW` until published, then `PUBLISHED`).
13. **Audit** (all append-only audit service events plus the evaluation audit table): `exam-evaluation.job.completed`
    is **not** audited per job (volume); audited: job failed (dead-letter), re-evaluation requested/completed, ranking run
    completed, results published, retry-failed. Per-attempt re-evaluation changes live in `exam_evaluation_audit`.
14. **Scale notes.** Burst of ≥ 1000 submissions only writes 1000 job rows in the submit transactions. A worker evaluates an
    attempt with 3 queries (attempt snapshot+answers+keys in two joins, then multi-row inserts), no per-question round trips.
    Add indexes: jobs `(status, run_after, priority)` partial where status in (QUEUED, RETRYING), jobs `(exam_id, status)`,
    evaluations `(exam_id, is_active)`, `(attempt_id)`. A test must evaluate ≥ 1000 seeded attempts with 4 parallel workers
    and prove exactly one active evaluation each, no duplicates, and rankings correct on a tied dataset.

## Frontend (binding)

- **Student result page** (superseded by [student-result-api.md](student-result-api.md); no polling any more) `/app/student/exam-attempts/:attemptId/result` (new route, outside exam chrome style as the
  receipt): calls the result API; PENDING/PROCESSING → friendly waiting state with Refresh and auto-poll every 30 s
  (stop when COMPLETED/FAILED); FAILED → reassurance message; COMPLETED → score card (score/maximum, percentage, PASS/FAIL
  badge, qualification and next level), percentile, three rank cards (overall/category/school with "of N"), section-wise table
  with bars. No correct answers. Link from the confirmation page and the receipt page ("View result") and from the student
  exam list where results appear.
- **Admin "Exam evaluation" page** `/app/admin/exams/:examId/evaluation` (new feature `exam-evaluation`, linked from the exam
  event details page): status counters (queue cards), queue health (oldest queued age), ranking status, publish readiness
  with blockers, buttons: Run ranking, Retry failed jobs, Publish results (confirm dialog; disabled when not ready),
  Re-evaluate (dialog: new answer key version prefilled with current+1, reason, scope, question ids when affected), failed
  jobs table, last re-evaluations. Requires `results:read` (view) / `results:publish` (actions). Auto-refresh every 15 s
  while jobs are unfinished.
- Template editor: add **Scoring configuration** (score precision, percentage precision, allow negative scores,
  section minimum percentage, tie-breakers ordered list, next-level override) beside the other policies; read-only for
  published versions.

## Storage (migration `202612150001_exam_evaluation`)

Tables/columns as above: `exams.answer_key_version`, `exam_template_versions.scoring_config`, jobs, evaluations, evaluation
questions/sections, rankings, ranking runs, re-evaluations, evaluation audit (append-only trigger); backfill: for every
existing finished attempt with a `results` row create evaluation version 1 (COMPLETED, active) without question rows is
**not** needed: instead create COMPLETED evaluation rows from `results`/`result_section_scores` (answer_key_version 1) so the
history is consistent; attempts finished without a result get a QUEUED job. Env settings documented in `.env.example`.

## Not built

Per-organization worker tuning UI, admin alerts beyond logs/audit/failed list (email/Slack), cycle-wide (multi-exam)
populations, custom ranking score formulas, question-by-question answer review after publication, PDF result cards,
editing answer keys from the admin UI.

## Changes during implementation

- **Worker cadence and settings.** The evaluation worker is a polling background job
  (`exam-evaluation-worker`) that runs on the shared poller (`JOBS_POLL_INTERVAL_MS`, 2 s) and keeps
  claiming while it finds a full batch; the sweep (`exam-evaluation-sweep`: stuck jobs, queued and
  automatic rankings) runs every 60 s. Tuning is **environment only** (`EVALUATION_WORKER_ENABLED`,
  `EVALUATION_WORKER_CONCURRENCY` default 4, `EVALUATION_WORKER_BATCH_SIZE` default 25, in
  `.env.example`); the per-organization settings `exam-evaluation.concurrency` / `.batch-size` named in decision 3
  were not built (the contract itself said environment config).
- **Claiming uses the database clock** (`run_after <= now()`), so a job written by the database is never
  "in the future" for a worker whose clock reads a few milliseconds behind. Tests inject a clock instead.
- **Totals floor per section.** The total is the sum of the sections' (floored) scores, as the contract says.
  That differs from the old synchronous scoring, which floored only the total: an attempt with one section
  below zero now scores that section as 0 (the exam-runner test expectation changed from 3.50 to 4.00).
  `allowNegativeScores: true` keeps negatives.
- **Qualification is the one field finalized after COMPLETED.** For `RANK` / `PERCENTILE` progression the
  evaluation is stored with `PENDING_RANKING` and the ranking run updates `qualification_status` and
  `next_level_code` (scores, results and marks never change except through a new evaluation version).
  Only the active evaluation of each student's latest finished attempt is in the ranking population, so an
  older attempt of the same student stays `PENDING_RANKING` under a rank rule.
- **Ranking runs** have a `QUEUED` state besides `RUNNING | COMPLETED | FAILED`. The admin endpoint answers 202
  and the sweep (or `processPendingRankings`) executes the run; a run whose exam still has unfinished
  evaluation jobs is refused (409 `EVALUATION_IN_PROGRESS`) when requested, and fails with that reason if jobs
  appear before it starts (the next sweep queues a new one). A `RUNNING` run older than 10 minutes is failed.
- **Jobs without questions** (attempts of exams that were never composed) are `CANCELLED`, not failed, and do
  not count as submitted attempts for publication readiness. A job of an attempt that is not finished is also
  `CANCELLED`. `NO_MARKS` (nothing scorable) is a permanent failure.
- **Student result.** `WITHHELD` results and results that are evaluated but not published read as `PROCESSING`;
  `FAILED` shows only when no evaluation exists and the job is dead-lettered. A re-evaluation that failed
  keeps showing the previous published result.
- **Re-evaluation** rescoring uses whatever keys are stored when the job runs (the admin corrects the
  question first); `AFFECTED_QUESTIONS` only narrows which attempts are queued (those whose snapshot contains
  one of the questions); with none it answers 202 with `attemptsQueued: 0`, status `COMPLETED` (the exam's
  `answer_key_version` is still bumped). Counters and the status of a re-evaluation are recomputed after each
  job commits, under a lock on its row. `retry-failed` also re-queues dead-lettered re-evaluation jobs.
- **Scoring configuration** is validated on its own (not against the template's sections): a section override
  for a position the template does not have is simply never used.
- **Backfill.** Finished attempts that already had a `results` row got a COMPLETED evaluation version 1 (section
  positions are the alphabetical order of the stored section names; `DISQUALIFIED` outcomes are skipped).
- **Monitoring.** `queueStats` (queued, processing, retrying, failed, completed, oldest queued age, average
  processing time) is returned by `GET .../evaluation` as `queue` and logs a warning when jobs are failed or the
  oldest queued job is older than 10 minutes. There is no separate alerting channel.
- **Fixed in the finalize flow:** `finalizeExamAttempt` no longer scores; it enqueues the job in the same
  transaction (`enqueueEvaluationJob`). The old `evaluate` / `passThreshold` / `insertResult` code in
  `exam-runner` was removed (the scoring lives in `exam-evaluation`).
