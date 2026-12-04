# 0015. Organization Admin dashboard: organization from the session, one endpoint per widget

- Status: Proposed (2026-12-04); the rules marked "to confirm" in
  [organization-dashboard-api.md](../organization-dashboard-api.md) await business sign-off
- Context: Organization Admin dashboard story (school and student summary, registration funnel,
  exam performance, top schools, proctoring, school drill-down, filters)

## Context

The Organization Admin landing page was a placeholder. The figures the story asks for are already
in tables that carry `organization_id` (and a copied `school_id`): `schools`, `student_profiles`,
`payments`, `exam_registrations`, `exam_attempts`, `results`, `proctoring_events`,
`proctoring_snapshots`. The School Admin dashboard (ADR 0012) and the Portal Admin dashboard
(ADR 0007) already fix the period, rate and ranking rules. Exams are not grouped into cycles, so
the story's exam-cycle filter has no data behind it. Revenue is a separate story (ADR 0016).

## Decision

1. A read-only `organization-dashboard` module serves
   `GET /api/v1/organization-admin/dashboard/{overview,summary,registrations,exam-performance,top-schools,proctoring}`
   and `GET /api/v1/organization-admin/schools/:schoolId/dashboard`, guarded by role
   `ORGANIZATION_ADMIN` and the existing permission `organization-admin-dashboard:view`.
2. **The organization comes only from the session.** No endpoint accepts an organization id;
   strict schemas reject unknown parameters. Filter ids (school, category, level, exam) are checked
   against the organization (400 naming the field); the drill-down answers 404 for a school outside
   it.
3. **Shared rules are reused, not copied**: period resolution (≤ 366 days, `PUBLIC_SITE_TIME_ZONE`),
   `rate()` (one decimal, `null` when there is nothing to divide by), the minimum of 5 results and
   the best-result-per-exam average come from the school-admin and admin dashboard modules'
   public exports.
4. **The funnel is nested** (registered ⊇ paid ⊇ appeared ⊇ qualified) so every conversion is a
   true share of the stage before, with the denominator returned.
5. **Ties share a rank**; only active schools are ranked; the criteria, minimum and tie rule are
   returned with the ranking.
6. **The exam-cycle filter is reported as unavailable** (`filters.examCycle.available = false`)
   rather than faked; the period covers the need until cycles exist.
7. **No server cache** (see the API doc); two indexes support the funnel and proctoring windows.

## Consequences

- One slow or failing widget does not block the others; the page makes six small requests.
- The meaning of "category" differs by widget (student vs exam category); each widget states the
  filters it uses.
- The drill-down funnel follows the student's current school, while performance follows the
  school on the registration; a student who changed school can appear under different schools.
- Performance at 100 schools / 100 k students is unmeasured until a load test runs.
