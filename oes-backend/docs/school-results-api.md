# School results and reports API

Backend module `src/modules/school-results` (prefix `/api/v1/school-admin/results`). A School
Admin sees the results of their own school's students, compares the school's section-wise
performance with the overall average, lists qualified students, and exports these as XLSX or PDF
through background jobs. Decision record: [ADR 0014](adr/0014-school-results-and-reports.md).

Rules marked **To confirm** are assumptions awaiting business sign-off.

## Access

Every endpoint uses `requireAccess({ allPermissions: ['results:read', 'reports:read'] })` and then
requires a school scope from the session.

| Caller                              | Result                         |
| ----------------------------------- | ------------------------------ |
| School Admin (session has a school) | 200, data for that school only |
| Portal / Organization Admin         | 403 `reason: no-school-scope`  |
| Student (no `reports:read`)         | 403                            |
| No session                          | 401                            |

- **The school comes only from the session** (`principal.tenant.schoolId`). No endpoint accepts a
  school id. The query schemas are strict, so `schoolId` or any other unknown parameter is a 400.
- Every query filters by `organization_id` and `school_id`. An export id belonging to another
  school is a 404 and reveals nothing.
- The section comparison returns aggregates only: no other school's id, name, students or scores.

## Endpoints

All responses use the `{ data }` envelope. Dates are `YYYY-MM-DD` in the organization's time zone.

| Method | Path                    | Purpose                                                    |
| ------ | ----------------------- | ---------------------------------------------------------- |
| GET    | `/options`              | School, grades, levels, exams with results, export limits  |
| GET    | `/`                     | Paged results list                                         |
| GET    | `/qualified-students`   | Paged qualified-students list                              |
| GET    | `/section-performance`  | School vs overall average per section for one exam         |
| GET    | `/exports`              | The school's 20 most recent exports                        |
| POST   | `/exports`              | Queue an export: 202, or 200 when an identical one is open |
| GET    | `/exports/:id`          | One export's status                                        |
| GET    | `/exports/:id/download` | The file (attachment, `Cache-Control: no-store`)           |

### Results list: `GET /`

Query (all optional): `examId`, `examLevelId`, `grade` (1–12), `from` and `to` (both or neither,
`to ≥ from`; the exam date), `resultStatus` (`PASS|FAIL|DISQUALIFIED|PENDING`),
`qualificationStatus` (`QUALIFIED|NOT_QUALIFIED|PENDING`), `page`, `pageSize` (≤ 100), `sort`
(fields `examDate`, `studentName`, `grade`, `score`; `-` for descending; default
`-examDate,studentName`).

Each row: `studentId`, `studentName`, `grade`, `exam {id, code, title}`, `examLevel`, `examDate`,
`score {marksObtained, totalMarks, percentage} | null`, `resultStatus`, `qualificationStatus`,
`nextEligibleLevel | null`, `publishedAt | null`. The page meta is `{page, pageSize, totalItems, totalPages}`.

### Qualified students: `GET /qualified-students`

Same filters as the results list except `resultStatus` and `sort`. `qualificationStatus` defaults
to `QUALIFIED`. The sort is fixed: latest exam first, then highest score, then name.

### Section performance: `GET /section-performance?examId=…[&grade=…]`

`examId` is required; an exam outside the organization is a 404. The response holds `exam`,
`grade`, `totals` (whole exam) and `sections[]`, each with `schoolAverage`, `overallAverage`,
`difference`, `schoolStudents`, `overallStudents`, `comparison` (`AVAILABLE|TOO_FEW_RESULTS`), plus
`minimumComparisonResults`.

### Exports

`POST /exports` body (strict, discriminated on `reportType`):

```json
{ "reportType": "RESULTS", "format": "XLSX", "filters": { "grade": 10 }, "sort": "-score" }
{ "reportType": "QUALIFIED_STUDENTS", "format": "PDF", "filters": { "examLevelId": "…" } }
{ "reportType": "SECTION_PERFORMANCE", "format": "XLSX", "filters": { "examId": "…" } }
```

The filters for each type are the same as those of its list endpoint. An export: `id`,
`reportType`, `format`, `status` (`PENDING|PROCESSING|COMPLETED|FAILED|EXPIRED`), `filters`,
`rowCount`, `fileName`, `sizeBytes`, `requestedAt`, `completedAt`, `expiresAt`,
`error {code, message} | null`, `downloadAvailable`.

`GET /exports/:id/download` returns 409 when the export is not completed, has expired, or its file
is missing.

## Rules

| Rule                                                                                                                                                      | Status         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| **Result of record** per student and exam: the latest PUBLISHED result, otherwise the latest computed one.                                                | **To confirm** |
| A result that is not PUBLISHED (provisional, withheld) shows as `PENDING`, and its marks are hidden (`score: null`).                                      | **To confirm** |
| Qualification reuses the student dashboard rule: published PASS → QUALIFIED; FAIL or DISQUALIFIED → NOT_QUALIFIED; otherwise PENDING.                     | Existing rule  |
| **Next eligible level**: the active level with the smallest sequence above the completed one; `null` when not qualified or at the top level.              | **To confirm** |
| The date filter applies to the exam date (the exam's start day in the organization's time zone).                                                          | **To confirm** |
| Section averages use the percentage per section, from PUBLISHED results only, taking each student's best result for the exam.                             | **To confirm** |
| "Overall average" means all PUBLISHED results in the organization for that exam, including this school.                                                   | **To confirm** |
| The overall average is hidden (`TOO_FEW_RESULTS`) when fewer than **5** results come from outside the school, so it cannot reveal other students' scores. | **To confirm** |
| Averages are rounded to one decimal. `difference` = school − overall, computed from the rounded figures. No data is `null`, shown as "—", never 0.        | Chosen         |

## Export lifecycle

1. `POST /exports` validates the filters (a SECTION_PERFORMANCE export for an unknown exam is a
   404 before anything is queued), writes a `PENDING` row in `school_report_exports` and records
   `school-results.export.requested`. An identical open export (same type, format, filters and
   school) is returned instead of a duplicate, with status 200.
2. The `school-results` module job claims the oldest pending export with
   `FOR UPDATE SKIP LOCKED` (or a `PROCESSING` one locked for more than 10 minutes), renders it and
   stores it in object storage with its SHA-256. It is then `COMPLETED`, with
   `school-results.export.completed` recorded under actor `system`.
3. Limits: XLSX 10,000 rows and PDF 2,000 rows (**to confirm**). Above the limit the export fails
   with `TOO_MANY_ROWS` and is not retried. Other errors are retried up to 3 attempts, then fail
   with `GENERATION_FAILED`. A failure records `school-results.export.failed`.
4. A download records `school-results.export.downloaded`.
5. **Retention**: files expire 24 hours after completion (**to confirm**). When the job has nothing
   to do it deletes expired files and marks those exports `EXPIRED`. Expired exports are kept
   as history.

The XLSX has a title row, the filters, a bold frozen header and an autofilter. Cells hold plain
values, never formulas, so names that begin with `=` cannot run. The PDF is landscape A4 and repeats
the header row on each page.

## Not built

- No email or notification when an export is ready; the page polls every 3 seconds while an
  export is pending.
- Pass rates per section and grade distribution charts are not part of this story.
