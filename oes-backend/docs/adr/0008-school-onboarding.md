# 0008. School onboarding: separate steps, emailed invitations, school-level access revocation

- Status: Accepted (2026-12-03)
- Context: Portal Admin school management epic (create, list, edit, deactivate, first School
  Admin)

## Context

Portal Admins must onboard schools (details, code, logo, grades) and their first School Admin,
invite that admin, list, search, filter and export schools, edit them, and deactivate them. The
`schools` table had only name, city and status, there were no school management endpoints, and
admin accounts could only be created with the `auth:create-user` CLI, which sets a password
directly. The epic's API references (R20–R22) are exam configuration and do not cover any of
this. The epic asks for retries without duplicates, for school creation to stand even when the
invitation fails, and for a deactivated school's School Admins to lose access while students and
their records stay.

## Decision

1. **Endpoints.** A `school-management` module serves `/api/v1/schools` (list, export, options,
   code suggestion and availability, logo upload, create, read, update, deactivate, activate,
   School Admins, invitation re-send). It owns no tables: schools and logos belong to the
   `schools` module, accounts and invitations to `auth` (which already depends on `schools`, so
   neither of them can import the other's HTTP layer). Every route needs the existing
   `schools:manage` permission (Portal Admin, Organization Admin) and works inside the caller's
   organization; another organization's school is 404. No new permission.
2. **Onboarding is separate requests**, never one: create the school, then create its School
   Admin (which sends the invitation), then re-send the invitation if needed. Each step reports
   its own result, so a failed invitation never undoes the school or the account.
3. **Retries are idempotent.** The create body carries a client-generated `requestId`; a repeat
   returns the school already created (200 instead of 201). Creating a School Admin whose email
   and mobile already belong to that school's admin returns the existing admin (`replayed`).
4. **School codes** are unique per organization (unique index on `(organization_id, code)`,
   upper case, `^[A-Z0-9][A-Z0-9-]{2,19}$`). `GET /schools/code-suggestion` proposes a free
   `SCH-XXXXXX` code (not reserved). On create, a GENERATED code taken in the meantime is replaced
   by a new one; a MANUAL code that is taken is a 409 `SCHOOL_CODE_TAKEN`. The availability check
   is advisory; the index decides. Codes cannot be edited.
5. **Invitations.** The School Admin account is created ACTIVE with a random unknown password and
   an `account_invitations` row (SHA-256 of a 256-bit token, 72 h expiry by default). The email
   links to `AUTH_INVITATION_URL?token=…`; `POST /auth/invitations/accept` sets the password,
   marks the email verified, and signs nobody in. Re-sending rotates the token (the old link
   stops working) and has a cooldown after a successful send; a failed send can be retried at
   once. Statuses: PENDING, SENT, FAILED, EXPIRED (derived), ACCEPTED.
6. **Logos** are uploaded first (`POST /schools/logos`, raw PNG/JPEG/WebP body, 1 MB by
   default, type checked by magic bytes and matched to Content-Type), stored in object storage
   under a generated key, and referenced by id. SVG is refused (it can carry scripts).
7. **Deactivation** sets the school inactive and ends every session of its School Admins at
   once. Sign-in, every session check and password reset refuse a School Admin whose school is
   inactive; their account status is untouched, so activating the school restores access.
   **Students keep their access** and nothing is deleted. Deactivated schools are already hidden
   from registration.
8. **Export** is CSV of the filtered, sorted list, refused (400) above `SCHOOLS_EXPORT_MAX_ROWS`
   rather than truncated. Cells that a spreadsheet would run as formulas are prefixed with `'`.

## Consequences

- Schools created before this migration get a generated code; their other new columns stay null
  until edited, so the API and the frontend treat them as "not set".
- The frontend runs the steps one after another and shows each one's outcome; it must not mark
  onboarding successful before the backend confirmed each step.
- The object storage port is in-memory until a live adapter is approved (docs/integrations.md):
  logos do not survive a restart in local and test environments.
- Uploaded logos that never get attached to a school stay in storage; a clean-up job can remove
  logos with no school after a day.
- Whether deactivation should also block students or other operations (exam registration,
  results) is an open business question; today it does not.
