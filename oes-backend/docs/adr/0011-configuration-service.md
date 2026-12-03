# 0011. Configuration service: a typed catalog over `system_settings`, all-or-nothing updates, change history

- Status: Accepted (2026-12-03)
- Context: System Settings epic (practice, authentication, re-attempts, proctoring,
  notifications, maintenance; change history)

## Context

`system_settings` (migration 202612020006) already stores JSON values at GLOBAL, ORGANIZATION
or SCHOOL scope behind a raw key/value API for Organization Admins, and
`DbTenantSettingsProvider` reads them. Only the registration fee and an `auth.otp` override
were read by code. The epic asks Portal Admins to manage typed settings with ranges, units and
defaults, change several at once without partial saves, confirm sensitive changes, see a change
history, and have changes apply across instances without a redeploy.

## Decision

1. **Catalog in code** (`modules/system-settings/setting-catalog.ts`): key, category, type
   (NUMBER, BOOLEAN, ENUM, TEXT), default (from the environment where one exists), min/max,
   unit, options, max length, `sensitive`, `restricted`, `editable`, and `inEffect`. Adding a
   setting is a code change; changing its value is not.
2. **Storage and scope.** Values are organization-wide: one ORGANIZATION-scope row per key in
   `system_settings`; no row means the default. No school, exam or template overrides (the
   raw API refuses catalog keys, 409, so values only change through the validated path).
3. **Endpoints** (`/api/v1/admin/settings`): `GET` (values + metadata + last change), `POST
/validate` (dry run), `PUT` (change, `{ settings: [{ key, value | null }],
acknowledgeSensitive }`), `GET /history`. New permissions `configuration:read` and
   `configuration:manage` for Portal and Organization Admins (matrix + migration
   202612030003). Public `GET /api/v1/maintenance/banner`.
4. **Updates are all or nothing.** Each value is checked (type, range, options, plain text up to
   the max length with control characters removed and `<`/`>` refused), then the rules between
   settings on the resulting values (lockout counting window ≥ lockout duration;
   disqualification threshold > warning threshold; the banner needs a message to be on). Any
   problem: 400 with one detail per key (`body.settings.<key>`), nothing saved, and the attempt
   recorded as FAILURE. Sensitive keys need `acknowledgeSensitive: true`. Changes of one
   organization are serialized by an advisory lock; `null` returns a key to its default.
5. **History.** `setting_changes` (append-only by trigger): key, previous and new value, admin,
   time, outcome, failure reason, change-set id. Filter by key, admin, date range (India
   time) and outcome, paginated. Values of `restricted` settings are never returned (none are
   restricted today). The audit trail also gets `system-settings.configuration.updated` /
   `.update-rejected` with the keys only.
6. **Propagation.** Readers query the value on every use (an indexed lookup); there is no cache
   to invalidate, so every instance sees a change on its next read. A missing or invalid stored
   value falls back to the default.
7. **What reads what today.** OTP validity (registration verification codes), the three lockout
   values (sign-in), the enquiry-alert email switch, and the maintenance banner (public
   endpoint, shown in every layout). Practice limit, re-attempt rules, snapshot interval and
   violation thresholds are stored and validated but report `inEffect: false` until those
   features exist. Notification templates needed for sign-in, recovery and onboarding are
   listed but not editable.

## Consequences

- No partial configuration can be saved, and every attempt is traceable.
- If per-request reads become a hot spot, add a short-lived cache keyed by organization with an
  explicit invalidation (e.g. PostgreSQL `LISTEN/NOTIFY`); the API does not change.
- New features must read their settings through `TenantSettingsProvider` with the catalog key.
