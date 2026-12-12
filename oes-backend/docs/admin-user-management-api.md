# Administrator user management API

Decision record: [ADR 0017](adr/0017-admin-user-management.md). OpenAPI: `/docs`, tag
`admin-users`. Every route needs a session with role **Organization Admin** and permission
`users:manage`. The organization always comes from the session; another organization's account
(or a School Admin or student id) is 404.

## Endpoints

| Operation                    | Endpoint (`/api/v1`)                                                         |
| ---------------------------- | ---------------------------------------------------------------------------- |
| List / search                | `GET /admin-users?page&pageSize&q&role&status&sort`                          |
| Invite                       | `POST /admin-users` `{ name, email, mobile, role }` (201, or 200 `replayed`) |
| Details                      | `GET /admin-users/{id}`                                                      |
| Edit (name, role, contact\*) | `PATCH /admin-users/{id}` `{ name?, email?, mobile?, role?, reason? }`       |
| Deactivate                   | `POST /admin-users/{id}/deactivate` `{ reason? }`                            |
| Reactivate                   | `POST /admin-users/{id}/reactivate` `{ reason? }`                            |
| Password reset (email)       | `POST /admin-users/{id}/password-reset`                                      |
| Re-send invitation           | `POST /admin-users/{id}/invitation`                                          |
| History                      | `GET /admin-users/{id}/history`                                              |

\* Email and mobile only while the invitation is not accepted.

Query and body schemas are strict: unknown parameters or fields are 400.

## Account shape

`id, name, email, mobile, role (PORTAL_ADMIN | ORGANIZATION_ADMIN), status, invitation,
createdAt, updatedAt, lastLoginAt, isSelf, lastActiveOrganizationAdmin, contactEditable,
allowedActions`.

- `status`: `ACTIVE` (can sign in), `INVITATION_PENDING` (invitation not accepted),
  `INACTIVE` (deactivated; stored as `users.status = DISABLED`, `SUSPENDED` shown the same).
- `allowedActions` ⊆ `EDIT, CHANGE_ROLE, DEACTIVATE, REACTIVATE, RESET_PASSWORD,
RESEND_INVITATION`. Clients offer exactly these.
- `lastActiveOrganizationAdmin`: the only Organization Admin who can sign in. Such an account has
  neither `CHANGE_ROLE` nor `DEACTIVATE`.

## Rules

- **List.** `q` matches name or email (case-insensitive substring); filter by `role` and `status`;
  sort by `name`, `email`, `role`, `createdAt`, `updatedAt` (`-` for descending). Only Portal
  Admins and Organization Admins are listed.
- **Invite.** Name 2–100, valid email, mobile 7–15 digits (required: every account has a unique
  mobile number), role. An email or mobile already in use → 409 `ACCOUNT_ALREADY_EXISTS` with the
  clashing field. Sending the exact same invitation again while it is pending answers 200
  `replayed: true` and sends nothing. The emailed link uses the existing accept endpoint
  `POST /auth/invitations/accept`.
- **Last Organization Admin.** The organization must always keep at least one Organization Admin
  who can sign in (ACTIVE and invitation accepted, or set up without one). Pending invitees do not
  count. Deactivating or demoting that admin — including oneself — is 409
  `LAST_ORGANIZATION_ADMIN`. The check runs under a per-organization transaction advisory lock, so
  two simultaneous requests can never both remove the last two admins.
- **Role change** takes effect on the account's next request (roles are read per request);
  sessions are not ended.
- **Edit.** A new email (pending invitation only) voids the unused invitation link and any open
  reset link. After acceptance, email and mobile → 409.
- **Deactivate** ends all the account's sessions at once (`sessionsRevoked`); sign-in is refused.
  Deactivate and reactivate are idempotent (`changed`).
- **Password reset** uses the normal reset workflow (single-use, expiring link by email). Only for
  ACTIVE accounts (else 409); 429 within the reset cooldown. Answers `SENT` or `FAILED`. No link or
  token appears in any response or log.
- **Re-send invitation** rotates the link (the old one stops working). 409 when accepted,
  deactivated or no invitation; 429 `INVITATION_RESEND_COOLDOWN` with `Retry-After`.
- **History**: newest first, up to 100 entries, allow-listed details; `available: false` with
  `AUDIT_SINK=log`.

## Audit events

`admin-users.account.invited|updated|deactivated|reactivated`, `admin-users.role.changed`
(`fromRole`, `toRole`, `self`, `reason`), `admin-users.password-reset.requested`,
`admin-users.invitation.sent|failed|resend-requested`, and `admin-users.request.rejected`
(`attempted`, `reason`) for refused requests: duplicates, last Organization Admin, locked contact
details, resets that are not allowed, invitation re-send refusals and cooldowns. Refused callers
(wrong role or permission) are recorded by the auth guard as `auth.access.denied`.

## Frontend

`oes-frontend/src/features/admin-users/`, at `/app/organization-admin/admin-users` (nav "Admin
users"). Invitations and role changes are confirmed in a dialog before they are sent.
