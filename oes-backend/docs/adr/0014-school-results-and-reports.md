# 0014. School results and reports: result of record, guarded comparison, async exports

- Status: Proposed (2026-12-04). The rules marked "to confirm" in
  [school-results-api.md](../school-results-api.md) await business sign-off.
- Context: the "School Results and Reports" story. A School Admin needs a results list,
  section-wise performance against the overall average, qualified students, and XLSX/PDF exports.

## Context

Results live in `results` (with section scores), one or more per student and exam (for example a
recomputation). Only PUBLISHED results are final. The School Admin dashboard (ADR 0012) already
takes the school from the session and exposes cross-school figures only as aggregates. There is no
report or export infrastructure. Exports of a few thousand rows are too slow to build inside a
request, and the files hold students' personal data.

## Decision

1. A `school-results` module serves `/api/v1/school-admin/results`. Access needs
   `results:read` **and** `reports:read` plus a school scope; the school comes only from the
   session, and the strict schemas reject `schoolId`. No new permission.
2. **Result of record**: per student and exam, the latest PUBLISHED result, otherwise the latest
   one (`DISTINCT ON`). A result that is not published shows as PENDING and hides its marks.
   Qualification reuses the student dashboard rule (`qualificationFromOutcome`), so a student and
   their school never see different answers.
3. **Comparison guarded against disclosure**: the overall average is returned only when at least
   5 published results come from outside the school; otherwise the response says
   `TOO_FEW_RESULTS`. With fewer, a school could work out other students' scores from the average.
4. **Exports are background jobs**: a `school_report_exports` table (migration
   `202612040003`) plus a job registered through `AppModule.jobs`. The job claims work with
   `FOR UPDATE SKIP LOCKED` and stores the file in object storage. Retry and limit rules:
   - an identical open request is reused;
   - row limits per format; going over fails as `TOO_MANY_ROWS` without a retry;
   - up to 3 attempts for other errors;
   - files are deleted 24 hours after completion.

   Every step is audited.

5. Plain SQL through Kysely's `sql` template (as in ADRs 0007 and 0012). XLSX through `exceljs` and
   PDF through `pdfkit`, both already dependencies. Cells hold plain values, never formulas.

## Consequences

- One request per section on the page; a failing section does not block the others.
- The export table gives the school an export history and gives operations an audit trail.
- In-process jobs are fine for one instance. With several instances `SKIP LOCKED` still prevents
  double work, but throughput is bounded by the poll interval.
- The thresholds (5 results, row limits, 24 h retention) are constants in
  `school-results.rules.ts`. Making them configurable is left until they are confirmed.

## Alternatives rejected

- **Generate files synchronously**: request timeouts for large schools, and a retry would repeat
  all the work.
- **Show the overall average always**: it leaks individual scores when few other schools sat the
  exam.
- **Count every computed result**: provisional marks could change after a school has exported them.
