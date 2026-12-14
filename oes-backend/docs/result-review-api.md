# Result review and publication

Shared contract for backend AND frontend. Module `src/modules/result-review`, migration
`202612220001_result_review_publication`. Envelopes `{ data }` / `{ error }`, session cookie, UTC `Z` timestamps.
Every GET is `Cache-Control: private, no-store`. Frontend: `features/result-review/`.

## Routes (under `/api/v1`)

Access: ORGANIZATION_ADMIN / PORTAL_ADMIN. "read" = `results:read`; "act" = `results:read` + `results:publish`. An
exam or attempt of another organization is a 404.

| Method | Path                                                  | Access | Purpose                                              |
| ------ | ----------------------------------------------------- | ------ | ---------------------------------------------------- |
| GET    | `/admin/exams/:examId/results/review-summary`         | read   | Counts, statistics, score bands, stage, latest publication |
| GET    | `/admin/exams/:examId/results/review`                 | read   | Paginated, server-filtered attempt list              |
| GET    | `/admin/exams/:examId/results/review/options`         | read   | Categories and schools (with counts) for the filters |
| GET    | `/admin/exam-attempts/:attemptId/result-review`       | read   | Result, sections, flags, allowed decisions, history (audited) |
| POST   | `/admin/exam-attempts/:attemptId/review`              | act    | `{ decision, reason? }`                              |
| GET    | `/admin/exams/:examId/results/publication-readiness`  | read   | `?scope=ALL|CATEGORY&categoryIds=a,b`                |
| POST   | `/admin/exams/:examId/results/publish`                | act    | Publish now (or schedule when `publishAt` is future) |
| POST   | `/admin/exams/:examId/results/publication-schedule`   | act    | Schedule (201)                                       |
| DELETE | `/admin/exams/:examId/results/publication-schedule`   | act    | Cancel the pending schedule                          |
| GET    | `/admin/exams/:examId/results/publication-status`     | read   | Current, scheduled, history, totals                  |

List query: `status, categoryId, schoolId, flagged=true|false, severity=WARNING|CRITICAL, qualificationStatus,
minPercentage, maxPercentage, search (name/email/attempt id), attemptId, page, pageSize (≤ 100)`. Ordered with
`PENDING_REVIEW` first.

## Review status (derived per attempt)

`PENDING_EVALUATION` → `PENDING_REVIEW` (needs review) or `READY_TO_PUBLISH` → `APPROVED` / `WITHHELD` /
`DISQUALIFIED` → `PUBLISHED`.

- **Needs review** = the attempt was flagged by the proctoring rules (`proctoring_review_status = FLAGGED`) or has at
  least one CRITICAL proctoring event. WARNING events alone are shown but do not block.
- **Transitions**: PENDING_REVIEW / READY_TO_PUBLISH → APPROVE, WITHHOLD, DISQUALIFY; APPROVED → WITHHOLD,
  DISQUALIFY; WITHHELD → APPROVE, DISQUALIFY; DISQUALIFIED and PUBLISHED → none. Anything else is 409
  `REVIEW_TRANSITION_NOT_ALLOWED`; an attempt without a completed evaluation is 409 `RESULT_NOT_EVALUATED`.
- A reason (5–500 characters) is required for WITHHOLD and DISQUALIFY. Decisions are stored append-only in
  `result_reviews` (a trigger refuses updates/deletes) and on `results.review_status/reviewed_*/review_reason`.
  WITHHOLD/DISQUALIFY set `results.status = WITHHELD`; APPROVE sets it back to PROVISIONAL.
- A decision that adds or removes a result from the ranking population queues a ranking run
  (`rankingRecalculationQueued: true`); evaluation readiness treats rankings as stale until it completes.

## Publication

- **Scope** `ALL` or `CATEGORY` + `categoryIds`. Evaluation and ranking blockers are exam-wide even for a category
  scope; review blockers count only the scope.
- **Blocked**: 409 `PUBLISH_VALIDATION_FAILED`, message = the first blocker, `details: [{ field: "readiness",
  issue }]` for each blocker ("Results cannot be published because N attempts are still pending review.", "N
  attempts have not finished evaluation.", ranking running or stale). Audit `result-publication.refused`.
- **Versioned and idempotent**: each publication that releases results gets the next `publication_version`;
  every released result has one `result_publication_items` row (unique per result), so a result is never published
  twice. Nothing left to publish returns the latest publication with `alreadyPublished: true` (no new version).
- **Compatibility**: `{ "confirm": true }` alone still means "the whole exam, now" (was the evaluation module's route).
- **After publishing**: audit `result-publication.published`; caches, level eligibility and improvement plans are
  refreshed (their sweeps follow PUBLISHED results); the leaderboard is calculated and published (step status
  PUBLISHED / SKIPPED / FAILED is recorded, a failure does not undo the publication).
- **Scheduling**: at least 1 minute and at most 90 days ahead; one pending schedule per exam (409
  `PUBLICATION_ALREADY_SCHEDULED`); readiness is checked at creation and again when it runs. A run that is no longer
  ready becomes FAILED (`PUBLISH_VALIDATION_FAILED` or `NOTHING_TO_PUBLISH`, audit
  `result-publication.schedule-failed`). Cancelling something not scheduled is 409 `PUBLICATION_NOT_SCHEDULED`.
  Audits `result-publication.scheduled` / `.schedule-cancelled`.
- **Notifications**: per released result, an in-app RESULT notification (link
  `/app/student/exam-attempts/:attemptId/result`) and an `EXAM_RESULT` email (idempotency key
  `EXAM_RESULT_PUBLISHED:{resultId}`), sent in batches of 200, up to 5 tries, tracked on the item.

## Jobs

- `result-publication-scheduler` (every 30 s): claims due schedules (`FOR UPDATE SKIP LOCKED`), one transaction each.
- `result-publication-notifications`: sends pending notifications for published items.

## To confirm

1. "Needs review" = rule-flagged or any CRITICAL event (WARNING alone does not block).
2. Statistics and score bands cover eligible results (ready, approved, published) only.
3. Exam-wide evaluation/ranking blockers apply to category publications.
4. Published results cannot be reviewed here; DISQUALIFIED is final.
5. Error details carry the blockers as `[{ field: "readiness", issue }]` rather than `{ pendingReviewCount }`;
   counts come from the readiness endpoint. Pagination uses `pageSize`, not `limit`.
