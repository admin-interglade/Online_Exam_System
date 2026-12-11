# Configuration API (System Settings)

Decision record: [ADR 0011](adr/0011-configuration-service.md). OpenAPI: `/docs`, tag
`configuration`. `configuration:read` to view, `configuration:manage` to change (Portal and
Organization Admins); values belong to the caller's organization.

## Confirmed endpoints vs. the epic

| Epic operation                  | Status               | Endpoint (`/api/v1`)                                                            |
| ------------------------------- | -------------------- | ------------------------------------------------------------------------------- |
| Retrieve settings + definitions | **New, implemented** | `GET /admin/settings` (values, defaults, types, ranges, units, last change)     |
| Update one or more settings     | **New, implemented** | `PUT /admin/settings` (`{ settings: [{ key, value }], acknowledgeSensitive }`)  |
| Validate settings               | **New, implemented** | `POST /admin/settings/validate` (same body, nothing saved)                      |
| Configuration history           | **New, implemented** | `GET /admin/settings/history?key&administratorId&from&to&outcome&page&pageSize` |
| Maintenance banner (public)     | **New, implemented** | `GET /maintenance/banner`                                                       |
| Cache refresh / propagation     | Not needed           | Values are read on every use; no cache (ADR 0011)                               |
| R20–R22 exam configuration      | Not related          | Per-exam configuration; not used here                                           |

The `{ data }` envelope applies; the epic's `{ success, … }` samples were illustrative.

## Settings

| Key                                     | Type    | Default                           | Range / options                              | In effect |
| --------------------------------------- | ------- | --------------------------------- | -------------------------------------------- | --------- |
| `registration.age-cutoff-date`          | DATE    | "" (not set: ages on the day)     | a real `YYYY-MM-DD` date, or ""              | yes       |
| `practice.daily-limit`                  | NUMBER  | 5                                 | 1–50 attempts per day                        | not yet   |
| `auth.otp-validity-seconds`             | NUMBER  | AUTH_OTP_TTL_SECONDS              | 60–3600 seconds                              | yes       |
| `auth.lockout.max-attempts`             | NUMBER  | AUTH_LOCKOUT_MAX_ATTEMPTS         | 3–20                                         | yes       |
| `auth.lockout.duration-minutes`         | NUMBER  | AUTH_LOCKOUT_DURATION_MINUTES     | 1–1440 minutes                               | yes       |
| `auth.lockout.reset-window-minutes`     | NUMBER  | AUTH_LOCKOUT_RESET_WINDOW_MINUTES | 1–1440 minutes, ≥ duration                   | yes       |
| `reattempts.enabled`                    | BOOLEAN | false                             |                                              | not yet   |
| `reattempts.max-count`                  | NUMBER  | 1                                 | 1–5                                          | not yet   |
| `reattempts.eligibility`                | ENUM    | FAILED_ONLY                       | FAILED_ONLY, NOT_DISQUALIFIED, ANY_COMPLETED | not yet   |
| `reattempts.cooldown-hours`             | NUMBER  | 24                                | 0–720 hours                                  | not yet   |
| `proctoring.snapshot-interval-seconds`  | NUMBER  | 60                                | 15–600 seconds                               | not yet   |
| `proctoring.warning-threshold`          | NUMBER  | 3                                 | 1–50 violations                              | not yet   |
| `proctoring.disqualification-threshold` | NUMBER  | 10                                | 2–100, > warning threshold                   | not yet   |
| `notifications.template.<id>.enabled`   | BOOLEAN | true                              | only `contact-request-received` is editable  | yes       |
| `maintenance.banner-message`            | TEXT    | ""                                | plain text, ≤ 300 characters                 | yes       |
| `maintenance.banner-enabled`            | BOOLEAN | false                             | needs a message                              | yes       |

Every key except the banner message and the template switches is sensitive: a change needs
`acknowledgeSensitive: true`.

`registration.age-cutoff-date` is the date student ages are counted on by self-registration,
School Admin registration (single and bulk), the public eligibility checker and admin
corrections of grade or date of birth. Changing it does not recalculate existing students'
categories; a student is re-evaluated when an admin next changes their grade or date of birth.

## Errors

- `400 VALIDATION_FAILED`, one detail per rejected key: `{ "field": "body.settings.<key>", "issue":
"Value must be between 1 and 50." }`. Nothing is saved; the attempt appears in the history
  with outcome FAILURE.
- `409 CONFLICT` from the raw `/system-settings` API for catalog keys.
