# School Performance Comparison API

Organization Admins rank and compare the schools of their organization. They can see a section
heatmap for one exam, export any view to XLSX or CSV, and share one school's report with that
school's School Admins. Module: `src/modules/school-performance/`. Decision record:
[ADR 0019](adr/0019-school-performance-comparison.md).

Every response uses the `{ data }` envelope ([ADR 0001](adr/0001-response-envelope.md)). The
organization always comes from the session. Every query and body schema is strict, so an unknown
parameter (for example `organizationId` or `examCycleId`) returns **400**. Ids are checked against
the caller's organization. An id from another organization returns 400 for a filter and 404 for a
path parameter.

Rules marked **to confirm** are provisional and need product sign-off.

## Access

| Endpoints                                         | Requirement                                                                                           |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `/api/v1/organization-admin/school-performance/*` | role `ORGANIZATION_ADMIN` **and** `organization-admin-dashboard:view`, `results:read`, `reports:read` |
| `/api/v1/school-admin/shared-performance-reports` | role `SCHOOL_ADMIN` **and** `reports:read`; the school comes from the session                         |

No new permission is introduced. A denied request is audited by `requireAccess`. The
Organization Admin read endpoints are not audited, because they return aggregates only.

## Shared filters

| Parameter     | Meaning                                                                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `from`, `to`  | Days (`YYYY-MM-DD`) in `PUBLIC_SITE_TIME_ZONE`. Give both or neither. The default is the last 365 days and the maximum range is 366 days (the dashboards' rule). |
| `categoryId`  | The exam's category.                                                                                                                                             |
| `examLevelId` | The exam's level.                                                                                                                                                |
| `examId`      | One exam. It must match `examLevelId` and `categoryId` when they are given; otherwise **400 `examId`**.                                                          |

An exam is in scope when it **started** within the period and has started by now.

**Exam cycle:** not available. Exams are not grouped into cycles. `GET /options` returns
`filters.examCycle = { available: false, reason: "NOT_IMPLEMENTED" }`, and the parameter is
rejected.

## Metrics (to confirm)

| Metric          | Definition                                                                                                                                                                                         | Sample (minimum 5)      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `AVERAGE_SCORE` | Mean of each student's **best PUBLISHED percentage per exam**. Provisional and withheld results never count; a disqualified result that was published does.                                        | student × exam results  |
| `PASS_RATE`     | Student × exam pairs whose best published result is PASS ÷ pairs with a published result (1 dp).                                                                                                   | results                 |
| `QUALIFIERS`    | Unique students with a published PASS at a level that has a **higher active level** (L1 → L2, L2 → L3), counted once per level, summed over levels. A pass at the top level qualifies for nothing. | results                 |
| `PARTICIPATION` | Registrations with at least one attempt ÷ CONFIRMED registrations (1 dp). Absent = registered − appeared.                                                                                          | CONFIRMED registrations |

These match the Organization Admin dashboard's top schools ranking and the School Admin
dashboard, so every screen shows the same figure. Several attempts by one student at the same
exam count once (their best attempt).

`null` means there is nothing to compute from. It is never shown as 0. For example, a school with
results but no qualifiers shows **0** qualifiers, while a school with no results shows `null`.

## Ranking (to confirm)

- **Competition ranking**, higher is better: equal values share a rank and the next rank skips
  (1, 1, 3). Ties are decided on the displayed (rounded) values.
- A school is ranked only when its sample reaches the **minimum of 5**. Schools below it are listed
  after the ranked schools with `rank: null` and `status: INSUFFICIENT_DATA`. A school with no data
  at all gets `NO_DATA`.
- **Inactive schools are not ranked.** They are left out of the ranking list. In the comparison
  and detail views they show `NOT_RANKED`.
- A school "participates" when it is active and has a registration or a published result in
  scope. Silent schools are not listed.
- Within one rank, schools are listed by larger sample, then name. This is display order only and
  never breaks a tie.

## Endpoints

Base path: `/api/v1/organization-admin/school-performance`

| Method & path                                                                    | Description                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /options`                                                                   | Schools (including inactive), categories, levels, the 200 most recent exams, metrics with labels, definitions and minimum samples, `compare: {min: 2, max: 10}`, `defaultPeriod`, `maxRangeDays`, and `filters.examCycle`.                                                                                                                                                            |
| `GET /rankings`                                                                  | `metric` (default `AVERAGE_SCORE`), shared filters, `page`, `pageSize`, and an optional `schoolId` that shows only that school's line (its rank is still among all schools). Returns `items[]` with `rank`, `status`, `school`, `value`, `sampleSize`, `minimumSample` and `figures`, plus `rankedSchools`, `participatingSchools` and `page`.                                        |
| `GET /section-performance`                                                       | **Heatmap.** `examId` (**required**), `categoryId`, and `schoolIds` (1–100, comma-separated or repeated). Returns the exam, `sections[]` (names, from that exam's published results), `scale {0,100,PERCENT}`, an `organization` line and one line per school. By default every school with published results for the exam is listed, inactive schools included and flagged.          |
| `GET /comparison`                                                                | `schoolIds` (**2–10**, unique, all in the organization; otherwise 400 `schoolIds`) and the shared filters. Returns per school its `figures`, `ranks` for each metric (`rank`, `status`, `value`, `rankedSchools`), `qualifiersByLevel`, and `sections` only when `examId` is given. Otherwise `sectionsUnavailableReason: SELECT_ONE_EXAM`.                                           |
| `GET /schools/:schoolId`                                                         | **Detail.** Figures, ranks, qualifiers per level (with the next level and its rate), organization figures over the active schools (rates from summed counts, and the mean of every best result rather than a mean of school means), each exam in scope, and the school's sections against the organization's for one `examId`. Returns **404** for a school outside the organization. |
| `GET /schools/:schoolId/share-recipients`                                        | The school's active School Admins with an email: `{id, name, email}`.                                                                                                                                                                                                                                                                                                                 |
| `GET /exports`, `POST /exports`, `GET /exports/:id`, `GET /exports/:id/download` | See [Exports](#exports).                                                                                                                                                                                                                                                                                                                                                              |
| `GET /shares`, `POST /shares`, `GET /shares/:id`                                 | See [Sharing](#sharing).                                                                                                                                                                                                                                                                                                                                                              |

### Section heatmap rules

- Sections are compared **only within one exam**, because exams have different sections. There is
  no multi-exam heatmap. The comparison and detail views ask for one exam
  (`SELECT_ONE_EXAM`).
- Each student counts once, through their best published result for the exam (highest
  percentage, then the latest published).
- Section percentage = marks obtained ÷ section total × 100. This puts sections with different
  maximum marks on one 0–100 scale. The whole-exam value is the mean best percentage.
- `average: null` with `students: 0` means no results. That is **distinct from 0**, which means
  the students scored nothing.
- **Incompatible filters → 400:** an `examId` from another organization, an exam outside the
  selected `categoryId`, or a missing `examId`.

## Exports

`POST /exports` (202, or 200 when an identical export is still PENDING or PROCESSING; the open job
is reused):

```json
{ "reportType": "RANKING",    "format": "XLSX", "filters": { "metric": "PASS_RATE", "from": "…", "to": "…" } }
{ "reportType": "COMPARISON", "format": "CSV",  "filters": { "schoolIds": ["…", "…"], "examId": "…" } }
{ "reportType": "HEATMAP",    "format": "CSV",  "filters": { "examId": "…", "categoryId": "…" } }
```

- The filters are validated when the export is requested (400) and again when it is generated.
  A file holds exactly what the matching screen endpoint returns, because the same service
  methods build both.
- **Background job:** `school-performance-exports` claims PENDING rows with
  `FOR UPDATE SKIP LOCKED`. A failure is retried up to 3 times. Invalid filters fail with
  `INVALID_FILTERS`.
- **XLSX:** sheet "Report" has a title row, a blank row, the header and the rows. Sheet "About"
  has the generation time, the filters by name, "Exam cycle: Not available", and the metric
  definitions. **CSV:** UTF-8 with a BOM; the same "About" lines come first, then a blank line,
  then the header and the rows.
- Every text cell starting with `= + - @ \t \r` is prefixed with `'`, which prevents formula
  injection. An empty cell means no data, not 0.
- File names contain no user text, for example `school-ranking-2026-12-04.xlsx`,
  `school-comparison-…csv` and `section-performance-…csv`.
- Files are stored privately and are downloadable for **24 hours (to confirm)**, only through
  `GET /exports/:id/download` (`Cache-Control: no-store`, `nosniff`). The endpoint returns 409 when
  the file is not ready or has expired, and 404 for another organization's export. Expired files
  are deleted.
- Audit events: `school-performance.export.requested`, `.completed`, `.failed` and `.downloaded`.

## Sharing

`POST /shares` (201, or 200 when replayed):

```json
{
  "schoolId": "…",
  "requestId": "<uuid generated once per share dialog>",
  "filters": { "examId": "…" },
  "message": "optional, ≤ 500"
}
```

1. The school must be in the organization (otherwise **404**) and active (otherwise **409**). It
   must have at least one active School Admin with an email (otherwise **409**, audited as a
   failure).
2. The school's detail report for those filters is **frozen** into
   `school_performance_shares.snapshot`. The snapshot holds aggregates only, never student data.
3. A recipient row is written for each active School Admin of **that school**. Suspended admins
   and admins of other schools are never included.
4. Each recipient gets an email containing **only a link**
   (`<app origin>/app/school/shared-reports/<id>`) and no figures. The idempotency key is
   `school-performance-share:<shareId>:<userId>`. Delivery is recorded per recipient as
   `SENT` or `FAILED`, with `deliveredAt`.
5. **Idempotency:** the same `(organization, sharer, requestId)` returns the first share with
   `replayed: true` and sends nothing. The same `requestId` used for a different school returns
   **409**.
6. Audit event: `school-performance.report.shared`, with recipient and delivery counts.

`GET /shares?schoolId&page&pageSize` and `GET /shares/:id` return the share with its recipients,
delivery status and `viewedAt`. `/shares/:id` also includes the frozen `report`.

### School Admin side

Base path: `/api/v1/school-admin/shared-performance-reports`

| Method & path | Description                                                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`       | Reports shared with the caller's school, newest first (`page`, `pageSize`).                                                                                                     |
| `GET /:id`    | One report (the frozen snapshot). Returns **404** for a share made for another school. It records the caller's `viewedAt` and audits `school-performance.shared-report.viewed`. |

A School Admin without a school in the session gets **403** `no-school-scope`.

## Data model

Migration `202612040008_school_performance`:

- `school_performance_exports`: organization, requester, type, format, the validated `filters`,
  status, attempts, file metadata (key, size, SHA-256), and errors and expiry.
- `school_performance_shares`: organization, school, sharer, `request_id` (unique per
  organization and sharer), filters, `snapshot` jsonb, message and `shared_at`.
- `school_performance_share_recipients`: `(share_id, user_id)`, email, `delivery_status`,
  `delivered_at` and `viewed_at`.

## Gaps

- No exam cycles exist, so there is no cycle filter. It is never faked.
- Ranking uses existing data only. Nothing is materialized, so every request computes over the
  period. If load grows, add a read model.
- Shares are snapshots and are not refreshed. A new share is needed for new figures.
