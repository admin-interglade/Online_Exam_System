# 0009. School Admin management: organization-wide accounts, derived access, reset via the normal workflow

- Status: Accepted (2026-12-03)
- Context: School Admin management epic (list, create, edit, deactivate, reactivate, password
  reset)

## Context

ADR 0008 lets Portal Admins create a school's first School Admin during onboarding. This epic
asks for one screen to manage every School Admin of the organization, several per school, with
deactivation that really blocks access, reactivation that follows the authentication rules, a
password reset that uses the configured workflow, and an audit history. No dedicated endpoints
existed; the epic's API references (exam configuration, attempts) do not cover it.

## Decision

1. **Endpoints.** A `school-admin-management` module (HTTP only) serves `/api/v1/school-admins`:
   list/search, create, read, update, deactivate, reactivate, password reset, invitation
   re-send, history. Accounts stay owned by the auth module (`SchoolAdminManagementService`).
   The existing `schools:manage` permission (Portal Admin, Organization Admin) covers it; no new
   permission. School-scoped callers are refused; another organization's account is 404; a
   `schoolId` of another organization is 403 (scope guard, audited).
2. **Statuses.** ACTIVE, and DEACTIVATED (stored as `users.status = DISABLED`; SUSPENDED is shown
   the same). Deactivation ends the account's sessions at once; sign-in and every session check
   already refuse non-ACTIVE admin accounts.
3. **`access` is derived, not stored**: `CAN_SIGN_IN`, `INVITATION_PENDING` (invitation not
   accepted), `SCHOOL_DEACTIVATED` (ADR 0008), `ACCOUNT_DEACTIVATED`. Reactivation restores the
   status only; `access` tells the admin whether the account can actually sign in yet.
4. **`allowedActions` come from the backend** (EDIT, DEACTIVATE or REACTIVATE, RESET_PASSWORD only
   for active accounts with a password at an active school, RESEND_INVITATION while an
   invitation is unaccepted and not cooling down). The frontend offers exactly these.
5. **Password reset** reuses `PasswordResetService`: the same single-use, time-limited email link,
   eligibility rules, cooldown and window limits as "forgot password". The admin gets only
   SENT / FAILED (429 when a reset was sent recently, 409 when not allowed); the link and token
   never reach the admin or a log.
6. **Edits.** Name, email, mobile, username and school are editable; role, status and password are
   not. A new email voids an unaccepted invitation link and any open reset link (both went to
   the old address). Moving to another active school is allowed and moves the invitation with
   the account.
7. **History** is read from `audit_events` (indexed by resource) with allow-listed metadata keys;
   with `AUDIT_SINK=log` the endpoint answers `available: false`.

## Consequences

- Any number of School Admins per school; the onboarding endpoints of ADR 0008 keep working.
- `audit-history.ts` is a shared reader other admin screens can use (students use it).
- Audit actions: `school-admins.account.created|updated|deactivated|reactivated`,
  `school-admins.password-reset.requested`, `school-admins.invitation.sent|failed|resend-requested`.
