# School Admin management API

Decision record: [ADR 0009](adr/0009-school-admin-management.md). OpenAPI: `/docs`, tag
`school-admins`. All routes need a session and `schools:manage` (Portal Admin, Organization
Admin), and reach only School Admins of the caller's organization.

## Confirmed endpoints vs. the epic

| Epic operation                        | Status               | Endpoint (`/api/v1`)                                                       |
| ------------------------------------- | -------------------- | -------------------------------------------------------------------------- |
| List / search School Admins           | **New, implemented** | `GET /school-admins?page&pageSize&q&schoolId&status&sort`                  |
| Create School Admin                   | **New, implemented** | `POST /school-admins` (201, or 200 `replayed` for the same admin)          |
| Retrieve details                      | **New, implemented** | `GET /school-admins/{id}`                                                  |
| Update details                        | **New, implemented** | `PATCH /school-admins/{id}`                                                |
| Deactivate / reactivate               | **New, implemented** | `POST /school-admins/{id}/deactivate`, `POST …/reactivate` (`{ reason? }`) |
| Trigger password reset                | **New, implemented** | `POST /school-admins/{id}/password-reset`                                  |
| Re-send invitation                    | **New, implemented** | `POST /school-admins/{id}/invitation`                                      |
| Administrative audit history          | **New, implemented** | `GET /school-admins/{id}/history`                                          |
| Reviewed references (exams, attempts) | Not related          | Not used                                                                   |

## Rules

- `q` matches name or email (substring, case-insensitive); `status` is `ACTIVE` or
  `DEACTIVATED`; sort by `name`, `email`, `updatedAt`, `createdAt` (`-` for descending).
- Each account carries `school` (id, name, code, status), `status`, derived `access`
  (`CAN_SIGN_IN`, `INVITATION_PENDING`, `SCHOOL_DEACTIVATED`, `ACCOUNT_DEACTIVATED`),
  `invitation`, `updatedAt` and `allowedActions`. Clients offer only `allowedActions`.
- Create/update: name 2–100, valid email, mobile 7–15 digits, optional username, `schoolId` of an
  active school of the organization (another organization's school → 403, an inactive one →
  409 `SCHOOL_INACTIVE`). Clashes → 409 `ACCOUNT_ALREADY_EXISTS` with the clashing field. Role,
  status and password cannot be sent (400). A new email voids an unused invitation link and
  open reset links.
- Deactivation ends all the account's sessions (`sessionsRevoked`) and blocks sign-in; both
  actions are idempotent (`changed`).
- Password reset: allowed for active accounts with a password at an active school (else 409),
  emails the normal reset link, answers `SENT` or `FAILED`; 429 within the reset cooldown or
  window limit. No link or token in any response.
- History: newest first, up to 100 entries, allow-listed details (changed fields, reason,
  sessions ended, school move, result); `available: false` with `AUDIT_SINK=log`.

## Audit events

`school-admins.account.created|updated|deactivated|reactivated`,
`school-admins.password-reset.requested` (plus the reset flow's own `auth.password-reset.*`),
`school-admins.invitation.sent|failed|resend-requested`, `auth.invitation.accepted`, and
`auth.access.denied` for refused callers.
