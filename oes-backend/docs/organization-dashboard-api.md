# Organization Admin dashboard API

Read-only figures about **one organization: the signed-in Organization Admin's**. Decision record:
[ADR 0015](adr/0015-organization-dashboard.md). OpenAPI: `/docs`, tag `organization-dashboard`.
Frontend: `/app/organization-admin` and the school drill-down
`/app/organization-admin/schools/:schoolId` (`oes-frontend/src/features/dashboards/organization-admin/`).
Revenue lives on its own page and API (`organization-revenue`, ADR 0016).

## Access

Every endpoint requires the role `ORGANIZATION_ADMIN` **and** the permission
`organization-admin-dashboard:view`. A denial is audited as `auth.access.denied`. **The organization
comes only from the session** (`principal.tenant.organizationId`); no endpoint accepts an
organization id (strict schemas answer 400 to any unknown parameter). A principal without an
organization scope gets 403 `no-organization-scope`. Every query filters by `organization_id`.

## Endpoints

| Endpoint                                                     | Widget                        | Query parameters                                                                           |
| ------------------------------------------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------ |
| `GET /api/v1/organization-admin/dashboard/overview`          | Header, filters, availability | none                                                                                       |
| `GET /api/v1/organization-admin/dashboard/summary`           | Schools and students          | `schoolId`, `categoryId`                                                                   |
| `GET /api/v1/organization-admin/dashboard/registrations`     | Registration funnel and trend | `from`, `to`, `schoolId`, `categoryId`, `examLevelId`, `examId`                            |
| `GET /api/v1/organization-admin/dashboard/exam-performance`  | Exam performance              | as registrations                                                                           |
| `GET /api/v1/organization-admin/dashboard/top-schools`       | Top schools                   | `from`, `to`, `categoryId`, `examLevelId`, `examId`, `metric`, `limit` (1–100, default 10) |
| `GET /api/v1/organization-admin/dashboard/proctoring`        | Proctoring summary            | as registrations                                                                           |
| `GET /api/v1/organization-admin/schools/:schoolId/dashboard` | School drill-down             | `from`, `to`, `categoryId`, `examLevelId`, `examId`                                        |

`overview.widgets.<id>.filters` lists the filters each endpoint accepts; the frontend sends a
widget only those. The drill-down answers **404 for a school outside the organization** (the same
answer as for a school that does not exist, so ids from other organizations are not confirmed).

Responses use the `{ data }` envelope (ADR 0001). Counts are integers. Rates and percentages are
numbers from 0 to 100 with one decimal; **`null` means "nothing to divide by"**, never 0. Money (drill-down
payments) is a decimal string per ISO-4217 currency, never summed across currencies.

## Filters

- **Period**: `from`/`to` (both or neither), calendar days in `PUBLIC_SITE_TIME_ZONE`, inclusive,
  at most 366 days (the admin-dashboard rule). Default: the last 365 days ending today.
- **School, category, exam level, exam**: UUIDs. Each must belong to the organization, and an
  exam must be at the selected level and in the selected category; otherwise 400 naming the field.
  The filter lists come from `overview.filterOptions` (schools include inactive ones, marked;
  exams are the 200 most recent).
- **Exam cycle**: not offered. Exams are not grouped into cycles in the data model, so
  `overview.filters.examCycle = { available: false, reason: 'NOT_IMPLEMENTED' }` and the
  frontend shows a disabled "Not available yet" control. Use the period instead.
- **What "category" means**: for the summary, the registration funnel and the drill-down
  students/payments it is the **student's** category; for exam performance, top schools and
  proctoring it is the **exam's** category.

## Calculation rules

Rules marked **(to confirm)** are choices made for this implementation that need business sign-off.

### Summary

- Schools: all of the organization's schools; active / inactive from `schools.is_active`.
- Students: `student_profiles` of the organization, by account status. **Active** = `ACTIVE`;
  **pending payment** = `PENDING_PAYMENT`; **inactive** = `SUSPENDED` + `DISABLED` **(to confirm)**.
  `atUnlistedSchool` counts students whose school is not set (independent candidates). Current
  figures: the period does not apply.

### Registration funnel

Cohort = students whose profile was **created in the period** (registration date). Each stage is a
subset of the one before, so conversions never exceed 100 %:

1. **Registered**: the cohort.
2. **Paid**: has a `REGISTRATION_FEE` payment with `paid_at` set.
3. **Appeared**: paid, and has an exam attempt (any exam, or the filtered exam/level) **(to confirm)**.
4. **Qualified**: appeared, and has a `PUBLISHED` `PASS` result for such an exam **(to confirm)**.

Each stage carries `fromPrevious` and `fromRegistered` with the denominator and its count. The
trend counts registrations (and those that paid) per day for periods up to 62 days, otherwise per
ISO week (Monday start).

### Exam performance

Exams that **start** in the period. Per exam: **registered** = `CONFIRMED` registrations;
**appeared** = registrations with an attempt; **absent** = registered − appeared;
**participation** = appeared ÷ registered; **published** = `PUBLISHED` results; **pass rate** =
`PASS` ÷ published; **results pending** = appeared − published (≥ 0). Provisional and withheld
results are not counted until published. Grouped by level, exam and school (school = the
registration's school).

### Top schools

Active schools only; exams that start in the period.

- `metric=performance` (default): mean of each student's **best published percentage per exam**
  (the school-admin ranking rule); minimum 5 published results.
- `metric=participation`: appeared ÷ confirmed registrations; minimum 5 registrations **(to confirm)**.
- **Ties share a rank** (competition ranking: 1, 2, 2, 4). Within a rank: more results (or
  registrations), then school name. Schools below the minimum are not ranked;
  `rankedSchools` / `participatingSchools` say how many qualified out of those with activity.
- `organizationAveragePercentage`: the same mean over all active schools' results.

### Proctoring

Events that **occurred** in the period. **Incidents** = `WARNING` + `CRITICAL` events (`INFO` is
not an incident) **(to confirm)**. **Reviews** = snapshots with at least one flag; **pending** =
`review_status = PENDING`, **reviewed** = `CLEARED` + `FLAGGED`. By event type and by school
(the attempt's school).

### School drill-down

The same rules for one school: students (current), the funnel (students whose **current**
school is this one), payments by status in the period (`created_at`), exam performance
(registrations made for this school), proctoring, and the school's average result.

## Performance and indexes

Every query is a bounded aggregate over one organization and at most 366 days. Migration
`202612040004_organization_dashboard_indexes` adds
`student_profiles (organization_id, created_at)` (funnel cohort) and
`proctoring_events (organization_id, occurred_at)` (proctoring window); the other queries use
existing indexes on `exam_registrations`, `exam_attempts`, `results` and `payments`. No load test
has been run yet: the target (p95 under 1 s for 100 schools / 100 k students) is unmeasured.

## Caching

**No server cache.** Figures are read live so a correction shows up at once and no cache can leak
across organizations. On the client, each widget query is fresh for 60 s, refetches every 5
minutes while the page is open, keeps the previous figures on screen while new filters load, and
aborts superseded requests. Revisit with a short per-organization cache if the load test misses
the target.

## Frontend

One React Query per widget, so each loads, fails and retries on its own; filters live in the URL
(`from`, `to`, `schoolId`, `categoryId`, `examLevelId`, `examId`); "Clear filters" returns to the
organization-wide default. School names link to the drill-down (keeping the filters except the
school), which links back with them and to the school's details page `/app/schools/:id`.
