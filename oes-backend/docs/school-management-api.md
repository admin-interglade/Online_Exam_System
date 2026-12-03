# School management API

School onboarding and management for Portal Admins. Decision record:
[ADR 0008](adr/0008-school-onboarding.md). OpenAPI: `/docs`, tag `schools` (and `auth` for the
public accept endpoint).

## Confirmed endpoints vs. the epic's capabilities

All paths are under `/api/v1`. Every `/schools` route needs a session and `schools:manage`
(Portal Admin, Organization Admin; 403 otherwise, audited) and only sees the caller's
organization (404 for another organization's school).

| Epic capability         | Status                | Endpoint                                                                         |
| ----------------------- | --------------------- | -------------------------------------------------------------------------------- |
| Create school           | **New, implemented**  | `POST /schools` (201; 200 when the same `requestId` already created it)          |
| Generate school code    | **New, implemented**  | `GET /schools/code-suggestion`; `GET /schools/code-availability?code=`           |
| List schools            | **New, implemented**  | `GET /schools?page&pageSize&q&status&board&state&city&sort`                      |
| Retrieve school details | **New, implemented**  | `GET /schools/{id}`                                                              |
| Update school           | **New, implemented**  | `PATCH /schools/{id}` (code and status not editable here)                        |
| Deactivate school       | **New, implemented**  | `POST /schools/{id}/deactivate`; `POST /schools/{id}/activate`                   |
| Create School Admin     | **New, implemented**  | `POST /schools/{id}/admins`; `GET /schools/{id}/admins`                          |
| Send invitation         | **New, implemented**  | Sent by `POST /schools/{id}/admins`; re-send `POST …/admins/{userId}/invitation` |
| Accept invitation       | **New, implemented**  | `POST /auth/invitations/accept` (public, rate limited)                           |
| Upload school logo      | **New, implemented**  | `POST /schools/logos` (raw image body); `GET /schools/{id}/logo`                 |
| Export schools          | **New, implemented**  | `GET /schools/export` (same filters and sort; CSV attachment)                    |
| Form reference lists    | **New, implemented**  | `GET /schools/options` (boards, states, grades, statuses, code rule, limits)     |
| R20–R22 exam admin      | Referenced, not built | Exam configuration; not related to schools and not used here                     |

Responses use the `{ data }` envelope (ADR 0001) except the CSV export and the logo image.

## Rules

- **Fields.** Name (≤ 200, unique per organization ignoring case), board (`CBSE`, `CISCE`,
  `STATE_BOARD`, `IB`, `CAMBRIDGE`, `NIOS`, `OTHER`), address (≤ 500), city (≤ 100), state (one of
  the 36 Indian states and union territories), contact person (≤ 100), email, phone (7–15
  digits, stored without separators), grades (1–12, at least one), optional logo, status
  (ACTIVE or DEACTIVATED, create only). Unknown fields are rejected.
- **Codes.** Upper case, `^[A-Z0-9][A-Z0-9-]{2,19}$`, unique per organization, never editable.
  `codeSource: GENERATED` lets the server replace a suggested code that was taken meanwhile;
  `MANUAL` answers 409 `SCHOOL_CODE_TAKEN`.
- **Retries.** Send one `requestId` (UUID) per create form; repeating it returns the same school.
  Creating the same School Admin (same email and mobile, same school) again returns it with
  `replayed: true`; other clashes are 409 `ACCOUNT_ALREADY_EXISTS` with the clashing fields.
- **Invitations.** Created with the account and emailed at once. `invitation.status`: PENDING
  (not sent yet), SENT, FAILED (account kept), EXPIRED (link past its expiry), ACCEPTED.
  Re-sending makes a new link (the old one stops working); after a successful send there is a
  cooldown (`AUTH_INVITATION_RESEND_COOLDOWN_SECONDS`, 429 with `Retry-After`); `canResend`
  and `resendAvailableAt` tell the client when. Accepted invitations cannot be re-sent (409).
  A deactivated school gets no new admins or invitations (409 `SCHOOL_INACTIVE`).
- **Deactivation.** Ends all sessions of the school's School Admins and blocks their sign-in,
  session use and password reset until the school is activated again. Students and all records
  are kept; students can still sign in. Both actions are idempotent (`changed: false`).
- **Logos.** PNG, JPEG or WebP, at most `SCHOOLS_LOGO_MAX_BYTES` (1 MB default); the file's
  bytes decide its type and must match the Content-Type (415 / 400 otherwise, 413 when too
  large). The returned `id` is the `logoId` for create and update; `logoId: null` removes it.
- **Export.** CSV (UTF-8 with BOM) with the list's filters and order; 400 when more than
  `SCHOOLS_EXPORT_MAX_ROWS` schools match. Formula-like cells are neutralized.

## Audit events

`schools.school.created`, `schools.school.create-rejected`, `schools.school.updated`, `schools.school.update-rejected`,
`schools.school.deactivated` (with the number of sessions ended), `schools.school.activated`,
`schools.logo.uploaded`, `schools.list.exported` (row count; the search text is not recorded),
`school-admins.account.created`, `school-admins.invitation.sent`, `school-admins.invitation.failed`,
`school-admins.invitation.resend-requested`, `auth.invitation.accepted`,
`auth.invitation.accept-failed`, and `auth.access.denied` for refused callers.

## Data mapping

| Epic data requirement    | Where it lives                                                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| School record            | `schools` (+ `code`, `board`, `address`, `state`, `contact_person`, `email`, `phone`, `logo_id`, `grades`, `onboarding_request_id`) |
| Logo reference           | `school_logos` (storage key, type, size, SHA-256, uploader); bytes in object storage                                                |
| School Admin association | `users.school_id` + `user_roles` (`SCHOOL_ADMIN`)                                                                                   |
| Invitation record        | `account_invitations` (token hash, status, expiry, send count, last sent / failure, accepted)                                       |
| Audit record             | Audit trail (`AUDIT_SINK`), actions listed above                                                                                    |

Migration: `202612030001_school_onboarding`.

## Not done

- Load testing with production-sized data.
- A live object storage adapter (logos are in memory outside production until one is approved).
- Clean-up of uploaded logos that were never attached to a school.
- Blocking students or other operations of a deactivated school (open business question).
