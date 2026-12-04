# School Admin dashboard API

Read-only figures about **one school: the signed-in School Admin's**. Decision record:
[ADR 0012](adr/0012-school-admin-dashboard.md). OpenAPI: `/docs`, tag `school-admin-dashboard`.
Frontend: `/app/school-admin` (`oes-frontend/src/features/dashboards/school-admin/`).

## Endpoints

| Endpoint                                            | Widget                             | Query parameters                                             |
| --------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------ |
| `GET /api/v1/school-admin/dashboard/overview`       | Page header, filters, availability | none                                                         |
| `GET /api/v1/school-admin/dashboard/students`       | A. Registered students             | `grade`, `categoryId`                                        |
| `GET /api/v1/school-admin/dashboard/payments`       | B. Payment status                  | `from`, `to`, `grade`, `categoryId`                          |
| `GET /api/v1/school-admin/dashboard/exams`          | C. Upcoming and completed exams    | `categoryId`, `examLevelId`, `limit` (1–50, default 5)       |
| `GET /api/v1/school-admin/dashboard/performance`    | D. Attendance and pass rates       | `from`, `to`, `grade`, `categoryId`, `examLevelId`, `examId` |
| `GET /api/v1/school-admin/dashboard/top-performers` | E. Top performers                  | as performance, plus `limit` (1–50, default 10)              |
| `GET /api/v1/school-admin/dashboard/ranking`        | F. School ranking                  | `from`, `to`, `categoryId`, `examLevelId`, `examId`          |
| none (no table or module yet)                       | G. Bulk uploads                    | `overview.widgets.bulkUploads.available = false`             |

`overview.widgets.<id>.filters` lists the filters each endpoint accepts, so the frontend sends a
widget only those. The illustrative JSON in the story maps as follows: `registeredStudents` →
`students`, `paymentStatus` → `payments.byGroup`, `upcomingExams` → `exams.upcoming`,
`examPerformance` → `performance.byExam` / `byLevel`, `topPerformers` → `top-performers.items`,
`schoolRanking` → `ranking.school.rank` and `ranking.rankedSchools`. The story's single combined
response was split per widget so that one slow or failing widget never blocks the others.

Responses use the `{ data }` envelope (ADR 0001). Counts are integers. Rates and percentages are
numbers from 0 to 100 (rates with one decimal); **`null` means "nothing to divide by"**, never 0.
Money is a decimal string per ISO-4217 currency, never summed across currencies.

## Access and isolation

| Request                                                         | Answer                                    |
| --------------------------------------------------------------- | ----------------------------------------- |
| No session                                                      | 401                                       |
| Student, Portal Admin, Organization Admin                       | 403, audited `auth.access.denied`         |
| School Admin whose session has no school                        | 403                                       |
| Any `schoolId` (or other unknown) query parameter               | 400 `VALIDATION_FAILED`                   |
| Invalid filter (`grade` outside 1–12, non-UUID ids, bad period) | 400 `VALIDATION_FAILED`                   |
| An id from another school or organization as a filter           | 200 with no matching rows (nothing leaks) |

- The school is `principal.tenant.schoolId`, re-read from `users.school_id` on every request.
  A deactivated school's School Admins are signed out by the session layer (ADR 0008).
- Every query filters by `organization_id` **and** `school_id`. The only cross-school query is the
  ranking, which returns a single row (see below).
- Student names appear only in top performers, and only for the caller's own school (School Admins
  hold `students:read` for their school, ADR 0003). No contact details are returned.
- Reads are not audited (nothing changes); denials are.

## Reporting period

- `from`/`to` are calendar days (`YYYY-MM-DD`) in `PUBLIC_SITE_TIME_ZONE` (default
  `Asia/Kolkata`), both included. Both or neither; `to ≥ from`; at most 366 days.
- **Default: the last 365 days ending today** (`overview.defaultPeriod`). _To confirm._
- Payments use `payments.created_at`. Performance, top performers and ranking use the exam's
  `starts_at` (and only exams that have started). Students and exams are current figures.

## Calculation rules

Items marked _to confirm_ are provisional and need business sign-off (story note: "confirm
payment statuses, pass-rate calculation, expected participant eligibility, top-performer
criteria, school-ranking methodology, bulk-upload data source").

| Widget         | Figure                | Rule                                                                                                                                                                                                                              |
| -------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| students       | total                 | `student_profiles` with `school_id` = the school, any account status; `byAccountStatus` splits by `users.status`                                                                                                                  |
|                | by grade              | `student_profiles.grade`, grades with at least one student                                                                                                                                                                        |
|                | by category           | every category of the organization (empty ones too), priority order; `pendingCategoryReview` = students without a category                                                                                                        |
| payments       | groups                | same as the Portal Admin dashboard: PAID = SUCCEEDED + PARTIALLY_REFUNDED; PENDING = CREATED + PENDING; UNSUCCESSFUL = FAILED + CANCELLED; REFUNDED. Every schema status is listed, zeros included. School = `payments.school_id` |
| exams          | upcoming              | SCHEDULED or PUBLISHED and not started, plus PUBLISHED exams whose window is open now (`phase: LIVE`). Listed when the school has registrations or eligible students. Soonest first                                               |
|                | completed             | PUBLISHED, CLOSED or ARCHIVED with `ends_at ≤ now`, listed when the school had registrations. Latest first                                                                                                                        |
|                | expectedParticipants  | the school's **CONFIRMED** registrations for the exam (paid and entitled to sit). _To confirm_                                                                                                                                    |
|                | pendingPayment        | the school's PENDING_PAYMENT registrations                                                                                                                                                                                        |
|                | eligibleStudents      | ACTIVE students of the school whose category = the exam's category (registered or not). _To confirm_                                                                                                                              |
| performance    | registered            | the school's CONFIRMED registrations for exams that started in the period (`exam_registrations.school_id`)                                                                                                                        |
|                | attended / attendance | of those, students with at least one attempt (any status: they started the exam) ÷ registered. _To confirm_                                                                                                                       |
|                | pass rate             | of the registered, students with a PUBLISHED result with outcome PASS ÷ students with any PUBLISHED result. Provisional and withheld results never count. _To confirm_                                                            |
|                | by level / totals     | sums of the per-exam counts; rates recomputed from the sums (not averages of rates)                                                                                                                                               |
| top performers | best result           | per student, the PUBLISHED result at the school (`results.school_id`) with the highest percentage, then marks, then earliest publication, among exams started in the period                                                       |
|                | schoolRank            | competition ranking by that percentage (ties share a rank: 1, 2, 2, 4). Without an exam filter, different exams are compared by percentage; choose an exam for like-for-like. _To confirm_                                        |
|                | examRank              | `results.rank`, the organization-wide rank stored when results were published                                                                                                                                                     |
| ranking        | metric                | per active school: the mean of each student's best PUBLISHED percentage per exam, for exams started in the period (`AVERAGE_BEST_PERCENTAGE`). _To confirm_                                                                       |
|                | eligibility           | schools with at least **5** such results are ranked (`MIN_RANKING_RESULTS`); fewer → `TOO_FEW_RESULTS`, none → `NO_RESULTS`. Inactive schools are never compared. _To confirm_                                                    |
|                | ties                  | equal means share a rank (`SHARED_RANK`)                                                                                                                                                                                          |
|                | what is returned      | the caller's rank, mean, result count and pass rate; `rankedSchools`, `participatingSchools` and the organization mean. Nothing identifies another school                                                                         |

Worked example (from the integration test): School A1 has published percentages 90, 40, 85, 65
on one exam and 75 (best of 30 and 75) on another → 5 results, mean 71.00, 4 passed (80.0 %).
School A2 has 5 results averaging 60 → A1 is #1 of 2 ranked schools; School A3, with one result,
participates but is not ranked.

## Performance

Every query is bounded by the organization and school and uses existing indexes
(`ix_student_profiles_school_id`, `ix_exam_registrations_organization_school`,
`ix_exam_registrations_exam_status`, `ix_exam_attempts_registration_id`,
`ix_results_organization_school`, `ix_results_exam_status`,
`ix_payments_organization_school_status`). Periods are capped at 366 days and lists at 50 items
(200 exam filter options). The ranking scans the organization's published results in the period,
which is the heaviest query; it has not been load-tested with production-sized data.

## Not built

- **Bulk upload jobs (widget G).** No table, module or upload operation exists. When it is
  built, add `GET /bulk-uploads` (file name, submitted at, status PENDING / PROCESSING /
  COMPLETED / FAILED, total / succeeded / failed records), scoped to the school, and set
  `available: true`.
- **Drill-down pages for School Admins** (student list, payments, exam details and results,
  upload details). The dashboard has the link targets and the filters to carry; their paths are
  `null` until the pages exist.
