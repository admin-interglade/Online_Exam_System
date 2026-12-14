# Architecture decision records

One file per decision: context, the decision, and its consequences. Add a new record rather than
editing an accepted one; mark the old one "Superseded by NNNN".

| ADR                                                          | Decision                                                                              | Status                    |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ------------------------- |
| [0001](0001-response-envelope.md)                            | Keep the `{ data }` / `{ error }` response envelope                                   | Accepted                  |
| [0002](0002-session-cookie-authentication.md)                | Opaque HttpOnly session cookie, not access/refresh JWTs                               | Accepted, amended by 0007 |
| [0003](0003-rbac-permission-matrix-and-data-scope.md)        | Permission matrix + role data scope; 403 for out-of-scope ids                         | Accepted                  |
| [0004](0004-aws-hosting-and-delivery.md)                     | Host on AWS ap-south-1 (ECS Fargate, RDS, ECR, Secrets Manager)                       | Accepted                  |
| [0005](0005-data-model.md)                                   | Core data model conventions (OES data model epic)                                     | Accepted                  |
| [0006](0006-public-contact-request-receipt.md)               | `success: true` in the public enquiry receipt                                         | Accepted                  |
| [0007](0007-admin-dashboard-read-model.md)                   | Portal Admin dashboard: per-widget aggregate endpoints, plain SQL                     | Accepted                  |
| [0008](0008-school-onboarding.md)                            | School onboarding: separate steps, invitations, access revocation                     | Accepted                  |
| [0009](0009-school-admin-management.md)                      | School Admin management: derived access, reset via the normal flow                    | Accepted                  |
| [0010](0010-student-management.md)                           | Student management: corrections, merge, change requests                               | Accepted                  |
| [0011](0011-configuration-service.md)                        | Configuration service: typed catalog, atomic updates, history                         | Accepted                  |
| [0012](0012-school-admin-dashboard.md)                       | School Admin dashboard: school from session, aggregate-only rank                      | Proposed                  |
| [0013](0013-school-student-registration-and-bulk-uploads.md) | School student registration and bulk uploads: shared rules, jobs                      | Proposed                  |
| [0014](0014-school-results-and-reports.md)                   | School results: result of record, guarded comparison, async exports                   | Proposed                  |
| [0015](0015-organization-dashboard.md)                       | Organization Admin dashboard: organization from session, per-widget                   | Proposed                  |
| [0016](0016-organization-revenue-dashboard.md)               | Organization revenue: existing payment data only, unavailable ≠ 0                     | Proposed                  |
| [0017](0017-admin-user-management.md)                        | Admin user management: central admins, last Organization Admin lock                   | Proposed                  |
| [0018](0018-financial-report-exports.md)                     | Financial report exports: revenue rules, background jobs, no invoices                 | Proposed                  |
| [0019](0019-school-performance-comparison.md)                | School performance comparison: shared figures, guarded ranking, snapshot sharing      | Proposed                  |
| [0020](0020-exam-templates.md)                               | Exam templates: versioned snapshots, server-side question bank check, locked versions | Proposed                  |
| [0021](0021-exam-scheduling.md)                              | Exam scheduling: events on `exams`, counted slot capacity, strict deadline            | Proposed                  |
| [0022](0022-exam-start-eligibility.md)                       | Exam start eligibility: server-side checks repeated on start, consent, advisory system check | Proposed           |
| [0023](0023-redis-distributed-cache.md)                      | Redis distributed cache; immutable exam paper snapshots and pre-warming               | Proposed                  |
| [0024](0024-message-queue.md)                                | Message queue: transactional outbox, pluggable broker (PostgreSQL / SQS), job tables stay the record | Proposed  |
| [0007](0007-access-and-refresh-tokens.md)                    | Opaque access + refresh tokens on the server-side session                             | Proposed                  |
