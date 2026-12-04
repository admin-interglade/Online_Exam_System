# 0019. School performance comparison: shared figures, guarded ranking, snapshot sharing

- Status: Proposed (2026-12-04). The rules marked "to confirm" in
  [school-performance-api.md](../school-performance-api.md) await product sign-off.
- Context: the Organization Admin story "School Performance Comparison Analytics". It covers
  rankings by four metrics, a section heatmap, multi-school comparison, school detail, XLSX and
  CSV exports, and sharing with School Admins.

## Context

The organization already has three views of school performance: the Organization Admin
dashboard's top schools ([ADR 0015](0015-organization-dashboard.md)), the School Admin dashboard
([ADR 0012](0012-school-admin-dashboard.md)) and School Results ([ADR 0014](0014-school-results-and-reports.md)).
If a fourth view computed "average score" or "qualified" differently, users would see conflicting
numbers. A small school with three perfect results would top any naive ranking. Exams have
different sections. Exams are not grouped into cycles. Shared reports must not leak student data
by email.

## Decision

1. **One performance figure.** Each student's best PUBLISHED percentage per exam is the figure
   behind the average and pass rate. The module reuses the period, rate and threshold helpers of
   the existing dashboards through their `index.ts`. Qualifiers follow School Results'
   next-active-level rule.
2. **Guarded competition ranking.** Ties share a rank (1, 1, 3). A school must have at least 5
   results (or 5 registrations, for participation) to be ranked; smaller schools are listed as
   `INSUFFICIENT_DATA`. Inactive schools are never ranked. `null` is never shown as 0.
3. **Sections within one exam only.** The heatmap requires `examId`. The comparison and detail
   views show sections only for one exam. Section percentages are normalized to 0–100.
4. **Organization from the session, strict schemas.** Every id is checked against the
   organization. The exam cycle filter is reported as unavailable and is rejected.
5. **Exports reuse the screen code** through the same service methods. They run as a background
   job with `SKIP LOCKED` claims and are stored privately for 24 hours. Files are formula-guarded,
   and XLSX/CSV include the filters and the definitions.
6. **Sharing is a snapshot.** The school detail is frozen into a jsonb snapshot (aggregates only)
   and sent to the school's active School Admins as an email with a link only. Delivery is
   tracked per recipient. The share is idempotent per `(organization, sharer, requestId)` and
   audited. School Admins read only their own school's shares (404 otherwise), and each view is
   recorded.

## Consequences

- Every screen agrees on the figures. Changing the performance rule means changing it in one
  place, in the dashboards' shared helpers.
- Figures are computed per request from existing tables; nothing is materialized. If the
  organization grows, a read model may be needed.
- Shared reports do not update. To share new figures, the Organization Admin shares again.
- Exam cycles, if they are introduced, need a new filter and a migration of the definitions.
