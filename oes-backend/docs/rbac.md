# Role-based access control (RBAC)

Who may call which API, and which data they may reach. The backend enforces all of it; frontend
route guards only improve usability. Decision record: [ADR 0003](adr/0003-rbac-permission-matrix-and-data-scope.md).

## The five actors

| Actor              | How the backend knows                             | Data scope                                                                    |
| ------------------ | ------------------------------------------------- | ----------------------------------------------------------------------------- |
| Visitor            | No valid session (not a stored role)              | Only routes marked `// PUBLIC:` (registration, login, public site, enquiries) |
| Student            | `user_roles` = `STUDENT`                          | **Self**: only their own records (`student_id` = their user id)               |
| School Admin       | `user_roles` = `SCHOOL_ADMIN` + `users.school_id` | **School**: only their assigned school and its students                       |
| Portal Admin       | `user_roles` = `PORTAL_ADMIN`                     | **Organization**: every school of their organization                          |
| Organization Admin | `user_roles` = `ORGANIZATION_ADMIN`               | **Organization**: every school of their organization                          |

A user holding several roles acts with the highest one: Organization Admin, then Portal Admin, then
School Admin, then Student (`ROLE_PRECEDENCE` in `src/modules/auth/access.ts`).

## Permission matrix

A permission says **which action** a role may take. The data it applies to comes from the role's
**scope** (table above): a School Admin with `students:read` reads only their school's students; a
Student with `results:read` reads only their own results.

Source of truth: `src/modules/auth/permission-matrix.ts`. It is seeded into `role_permissions`
(migrations `202612020007`, `202612020012` and later permission migrations), and the PostgreSQL test suite fails while the
database and the file disagree. Regenerate this table with `npm run rbac:matrix`.

| Permission                          | What it allows                                                             | Org Admin | Portal Admin | School Admin | Student | Visitor |
| ----------------------------------- | -------------------------------------------------------------------------- | --------- | ------------ | ------------ | ------- | ------- |
| `student-dashboard:view`            | Open the student dashboard                                                 |           |              |              | ✓       |         |
| `student-profile:update`            | Update own contact details, address and photo                              |           |              |              | ✓       |         |
| `notifications:read`                | View own notifications                                                     |           |              |              | ✓       |         |
| `notifications:update`              | Mark own notifications as read                                             |           |              |              | ✓       |         |
| `school-admin-dashboard:view`       | Open the school admin dashboard                                            |           |              | ✓            |         |         |
| `portal-admin-dashboard:view`       | Open the portal admin dashboard                                            |           | ✓            |              |         |         |
| `organization-admin-dashboard:view` | Open the organization admin dashboard                                      | ✓         |              |              |         |         |
| `organization:read`                 | View organization details                                                  | ✓         | ✓            |              |         |         |
| `organization:manage`               | Change organization details                                                | ✓         |              |              |         |         |
| `schools:read`                      | View schools                                                               | ✓         | ✓            | ✓            |         |         |
| `schools:manage`                    | Create, change and deactivate schools                                      | ✓         | ✓            |              |         |         |
| `users:read`                        | View user accounts                                                         | ✓         | ✓            | ✓            |         |         |
| `users:manage`                      | Create, change and disable admin accounts and roles                        | ✓         |              |              |         |         |
| `students:read`                     | View student profiles                                                      | ✓         | ✓            | ✓            | ✓       |         |
| `students:manage`                   | Change student profiles and status                                         | ✓         | ✓            | ✓            |         |         |
| `student-categories:read`           | View student categories                                                    | ✓         | ✓            | ✓            |         |         |
| `student-categories:manage`         | Create and change student categories                                       | ✓         | ✓            |              |         |         |
| `exams:read`                        | View exams and exam levels                                                 | ✓         | ✓            | ✓            | ✓       |         |
| `exams:manage`                      | Create, schedule and publish exams and exam levels                         | ✓         | ✓            |              |         |         |
| `exam-slots:assign`                 | Assign eligible students to exam slots (school admins: own school only)    | ✓         | ✓            | ✓            |         |         |
| `exam-slots:select`                 | Choose an exam slot for oneself                                            |           |              |              | ✓       |         |
| `questions:read`                    | View question banks                                                        | ✓         | ✓            |              |         |         |
| `questions:manage`                  | Create and change questions                                                | ✓         | ✓            |              |         |         |
| `questions:review`                  | Approve or reject questions in the question bank                           | ✓         | ✓            |              |         |         |
| `attempts:take`                     | Start and submit exam attempts                                             |           |              |              | ✓       |         |
| `attempts:read`                     | View exam attempts                                                         | ✓         | ✓            | ✓            | ✓       |         |
| `attempts:force-submit`             | Force-submit a running exam attempt (proctoring action)                    | ✓         | ✓            |              |         |         |
| `level3:correct`                    | Correct finalized Level 3 attendance and results                           | ✓         | ✓            |              |         |         |
| `support:read`                       | Look up a student's attempts and an attempt's event timeline (school admins only when the organization enables it, own school only) | ✓ | ✓ | ✓ |  |  |
| `operations:read`                  | View alerts, incidents, exam-window monitoring and readiness checks         | ✓         | ✓            |              |         |         |
| `operations:manage`                | Acknowledge alerts, manage incidents, maintenance windows and thresholds    |           | ✓            |              |         |         |
| `logging:manage`                    | Read and temporarily change the runtime log level (audited)                |           | ✓            |              |         |         |
| `results:read`                      | View results and performance                                               | ✓         | ✓            | ✓            | ✓       |         |
| `results:publish`                   | Compute, override and publish results                                      | ✓         | ✓            |              |         |         |
| `payments:create`                   | Pay registration and exam fees                                             |           |              |              | ✓       |         |
| `payments:read`                     | View payments and transactions                                             | ✓         | ✓            | ✓            | ✓       |         |
| `payments:refund`                   | Refund payments                                                            | ✓         |              |              |         |         |
| `payments:reconcile`                | View reconciliation runs and mismatches; start a reconciliation            | ✓         |              |              |         |         |
| `study-materials:read`              | View study materials                                                       | ✓         | ✓            | ✓            | ✓       |         |
| `study-materials:manage`            | Upload and change study materials                                          | ✓         | ✓            |              |         |         |
| `proctoring:read`                   | View proctoring snapshots and events                                       | ✓         | ✓            | ✓            |         |         |
| `proctoring:review`                 | Review and decide on proctoring flags                                      | ✓         | ✓            |              |         |         |
| `contact-requests:read`             | View contact and enquiry requests                                          | ✓         | ✓            |              |         |         |
| `contact-requests:manage`           | Change the follow-up status of enquiries                                   | ✓         | ✓            |              |         |         |
| `email-templates:read`              | View email templates and their versions                                    |           | ✓            |              |         |         |
| `email-templates:manage`            | Create, change, activate, deactivate and test email templates              |           | ✓            |              |         |         |
| `email-notifications:read`          | View email notification history and delivery details                       | ✓         | ✓            |              |         |         |
| `email-history:read`                | View own email history                                                     |           |              |              | ✓       |         |
| `message-templates:read`            | View SMS and WhatsApp templates                                            |           | ✓            |              |         |         |
| `message-templates:manage`          | Create, change and activate SMS templates; sync and map WhatsApp templates |           | ✓            |              |         |         |
| `message-notifications:read`        | View the SMS / WhatsApp dashboard, history and delivery details            | ✓         | ✓            |              |         |         |
| `message-notifications:retry`       | Queue a failed SMS / WhatsApp message again                                |           | ✓            |              |         |         |
| `notification-channels:read`        | View the SMS / WhatsApp channel configuration                              | ✓         | ✓            |              |         |         |
| `notification-channels:manage`      | Change the SMS / WhatsApp channel configuration                            |           | ✓            |              |         |         |
| `notification-preferences:manage`   | Manage own notification preferences                                        |           |              |              | ✓       |         |
| `notification-history:read`         | View own notification history                                              |           |              |              | ✓       |         |
| `broadcasts:read`                   | View broadcast announcements, statistics and failed deliveries             |           | ✓            |              |         |         |
| `broadcasts:manage`                 | Send, schedule, change and cancel broadcasts; configure exam reminders     |           | ✓            |              |         |         |
| `study-materials:view`              | Browse, open and download published study materials                        |           |              |              | ✓       |         |
| `improvement-plan:view`             | View own improvement plan, recommendations and progress                    |           |              |              | ✓       |         |
| `certificates:read`                 | View issued certificates, their history and templates                      | ✓         | ✓            |              |         |         |
| `certificates:manage`               | Regenerate and revoke certificates; retry failed generation                | ✓         | ✓            |              |         |         |
| `certificate-templates:manage`      | Create, version, activate and deactivate certificate templates             | ✓         | ✓            |              |         |         |
| `reattempt-rules:read`              | View the Level 1 re-attempt rules and their versions                       | ✓         | ✓            |              |         |         |
| `reattempt-rules:manage`            | Change the Level 1 re-attempt rules and approve re-attempts                |           | ✓            |              |         |         |
| `reattempt:use`                     | Check re-attempt eligibility and register for a re-attempt                 |           |              |              | ✓       |         |
| `engagement-campaigns:read`         | View engagement campaigns and their runs                                   | ✓         | ✓            |              |         |         |
| `engagement-campaigns:manage`       | Create, change, pause and resume engagement campaigns                      | ✓         | ✓            |              |         |         |
| `engagement-metrics:read`           | View engagement campaign metrics                                           | ✓         | ✓            |              |         |         |
| `engagement:use`                    | Use engagement notifications, communication preferences and reminders      |           |              |              | ✓       |         |
| `reports:read`                      | View reports                                                               | ✓         | ✓            | ✓            |         |         |
| `audit-logs:read`                   | View the audit trail                                                       | ✓         |              |              |         |         |
| `configuration:read`                | View system configuration and its change history                           | ✓         | ✓            |              |         |         |
| `configuration:manage`              | Change system configuration                                                | ✓         | ✓            |              |         |         |
| `system-settings:read`              | View system settings                                                       | ✓         |              |              |         |         |
| `system-settings:manage`            | Create, change and delete system settings                                  | ✓         |              |              |         |         |
| `queues:read`                       | View queue depth, consumers and dead-lettered messages                     | ✓         |              |              |         |         |
| `queues:manage`                     | Replay or resolve dead-lettered messages                                   | ✓         |              |              |         |         |

### Level 3 (in-person exam, docs/level3-api.md)

Level 3 adds no permission code. `/api/v1/admin/exams/level-3/**`: every change needs `exams:read` + `exams:manage` and the Portal or Organization Admin role; reads (shortlist, allocations, admit card list and download) also accept a School Admin, confined to their own school's students. `/api/v1/student/exams/level-3/**` is the signed-in student's own data (`exams:read`, `attempts:take` for the attendance confirmation); no student id is ever sent. `GET /api/v1/exams/level-3/admit-cards/verify/:token` is public (rate limited, signed token, minimum data).

## How a protected request is authorized

1. **Authenticate:** `requireAuth` / `requireAccess` resolve the opaque session cookie to a
   principal. Roles, permissions, `organization_id` and `school_id` are read from the database on
   every request, never from the client. No session → **401 UNAUTHENTICATED**.
2. **Permission:** `requireAccess({ allPermissions: [...] })` checks the matrix. Missing → **403**.
3. **Data scope:** for a `schoolId` / `studentId` the client sends (path, query or body),
   `requireScope` from `modules/auth` checks it against the caller's scope before any controller
   or query runs. Outside the scope, or unknown → **403** (the same answer either way, so ids of
   other schools cannot be probed).
4. **Service layer:** services take the tenant from the principal (`requireTenant`, `userId`) and
   every repository query is filtered by `organization_id` (and `school_id`). A resource that is
   loaded by its own id and is not visible to the caller answers **404**.

```ts
api.get(
  '/students/:studentId/results',
  {
    preHandler: [
      requireAccess({ allPermissions: ['results:read'] }),
      requireScope({ studentId: { in: 'params', name: 'studentId' } }),
    ],
  },
  handler,
);
```

## Denials are audited

Every 403 FORBIDDEN, from a guard or a service, is written by the error handler as an
`auth.access.denied` audit event (outcome `denied`) with the user, session, roles, method and
route template (no ids or query strings), time, correlation id and an internal reason such as
`missing-permission exams:manage` or `student-out-of-scope`. The reason is never sent to the
client. With `AUDIT_SINK=database` (required in staging and production) events land in the
append-only `audit_events` table.

## Changing the matrix

1. Edit `permission-matrix.ts`.
2. Add a migration that inserts or deletes the same `permissions` / `role_permissions` rows
   (never edit a migration that already ran).
3. Run the PostgreSQL tests (`TEST_DATABASE_URL=… npm test`) and `npm run rbac:matrix` for this page.

Grants take effect on each user's next request (permissions are not cached in the session).
