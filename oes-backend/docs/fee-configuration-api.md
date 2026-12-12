# Fee configuration and coupons API

Organization and Portal Admins configure the registration fee per student category and exam
cycle, and discount coupons. Frontend contract:
`oes-frontend/docs/api-contracts/fee-configuration.md`. Code: `src/modules/payments/fee-configuration.*`
and `src/modules/payments/coupons.*`. Tables: migration `202612090001` (`fee_configurations`,
`coupons`, `coupon_schools`).

Viewing needs `configuration:read`; writes need `configuration:read` + `configuration:manage`
(both granted to Portal and Organization Admins). Everything is scoped to the caller's
organization; an id from another organization is a 404. Nothing is deleted: payments and
redemptions reference fees and coupons, so they are deactivated.

## Money and dates

- Amounts are **main units** as JSON numbers (`1180`, `99.5`), at most two decimals, at most
  10,000,000. Stored as `numeric(12, 2)`; converted with `money.ts` (no float arithmetic).
  Currency is set by the backend: `INR`.
- Fee dates are calendar days `YYYY-MM-DD`, inclusive; `effectiveTo: null` = open-ended.
- Coupons store calendar days. The form sends ISO instants (`datetime-local`), so `validFrom` /
  `validTo` accept `YYYY-MM-DD` **or** an ISO 8601 date-time; an instant becomes its calendar day
  in `PUBLIC_SITE_TIME_ZONE` (default `Asia/Kolkata`). Responses give `validFrom` = start of the
  first day and `validTo` = end of the last day (23:59:59.999) in that time zone, as UTC
  instants, plus the stored days as `validFromDate` / `validToDate`.

## Exam cycles

There is no exam-cycle table. `examCycleId` is an admin-chosen code, 1–64 characters of
`A–Z a–z 0–9 . _ -` (e.g. `2026-27`), matched exactly. `examCycleName` is always `null`.
`GET /admin/fee-configurations/options` lists the codes already used so a form can offer them.

## Fee configurations — `/api/v1/admin/fee-configurations`

| Method | Path          | Body / query                                                                                     | Success |
| ------ | ------------- | ------------------------------------------------------------------------------------------------ | ------- |
| GET    | `/`           | `page`, `pageSize` (≤100), `categoryId`, `examCycleId`, `status`                                 | 200     |
| GET    | `/options`    | —: `{ categories: [{ id, name, active }], examCycles: [{ id }] }`                                | 200     |
| POST   | `/`           | `{ categoryId, examCycleId, registrationFee, reattemptFee, effectiveFrom, effectiveTo, status }` | 201     |
| PUT    | `/:id`        | same body (full replace)                                                                         | 200     |
| PATCH  | `/:id/status` | `{ status: "ACTIVE" \| "INACTIVE" }`                                                             | 200     |

List: `{ data: [...], meta: { pagination: { page, pageSize, totalItems, totalPages } } }`, newest
effective date first. Item: `id, categoryId, categoryName, examCycleId, examCycleName (null),
registrationFee, reattemptFee, currency, effectiveFrom, effectiveTo, status, createdAt,
updatedAt`. Writes return the item. Writes accept an optional `expectedUpdatedAt`: a different
value is a 409 `CONFLICT`.

Rules:

- `registrationFee > 0`, `reattemptFee ≥ 0`, `effectiveTo ≥ effectiveFrom` (400 with field).
- `categoryId` must be a student category of the caller's organization: otherwise 400
  `VALIDATION_FAILED`, `details[].field = "categoryId"` (a body id is input, not a resource
  lookup, so not 404).
- Two **ACTIVE** fees of the same organization, category and cycle may not share a day:
  409 `FEE_PERIOD_OVERLAP` (details on `effectiveFrom` / `effectiveTo`). Checked inside the
  transaction under `pg_advisory_xact_lock` keyed by organization + category + cycle, on create,
  edit and activation. Inactive fees may overlap.
- Repeating a status change changes nothing and is not audited.

Audit: `payments.fee-configuration.created | updated | activated | deactivated` (updated carries
the changed fields and before/after values).

## Coupons — `/api/v1/admin/coupons`

| Method | Path          | Body / query                                                                               | Success |
| ------ | ------------- | ------------------------------------------------------------------------------------------ | ------- |
| GET    | `/`           | `page`, `pageSize`, `q` (code contains, case-insensitive), `status`, `discountType`        | 200     |
| POST   | `/`           | `{ code, discountType, discountValue, validFrom, validTo, usageLimit, schoolIds, status }` | 201     |
| PUT    | `/:id`        | same body (full replace)                                                                   | 200     |
| PATCH  | `/:id/status` | `{ status }`                                                                               | 200     |

Item: `id, code, discountType (PERCENTAGE|FLAT), discountValue, currency, validFrom, validTo,
validFromDate, validToDate, usageLimit (null = unlimited), usedCount, schoolIds ([] = every
school), status, createdAt, updatedAt`. Newest first.

Rules:

- `code` is trimmed and upper-cased; 3–40 of `A–Z 0–9 _ -`. A code already used in the
  organization: 409 `COUPON_CODE_EXISTS` (field `code`; also mapped from the
  `uq_coupons_organization_code` unique violation when two requests race).
- PERCENTAGE: `0 < discountValue ≤ 100`; FLAT: `discountValue > 0` (main units, INR).
- `validTo ≥ validFrom` (as calendar days). `usageLimit` null or 1–1,000,000.
- On edit, `usageLimit` below the coupon's `usedCount`: 422 `COUPON_USAGE_LIMIT_BELOW_USED`
  (field `usageLimit`).
- Every `schoolIds` entry must be a school of the organization: otherwise 400, field
  `schoolIds`. The restriction rows are replaced in the same transaction.
- Changing the code or discount of a coupon that was already used is allowed; the
  `payments.coupon.updated` audit records the changed fields, before/after values and
  `usedCount`.

Audit: `payments.coupon.created | updated | activated | deactivated`.

## Errors

Validation errors come from the route schema as `details[].field = "body.<field>"` (the frontend
strips `body.`) and from the service as `details[].field = "<field>"`.

| Status | Code                            | When                                              |
| ------ | ------------------------------- | ------------------------------------------------- |
| 400    | `VALIDATION_FAILED`             | Bad input, foreign `categoryId` / `schoolIds`     |
| 401    | `UNAUTHENTICATED`               | No session                                        |
| 403    | `FORBIDDEN`                     | Missing permission                                |
| 404    | `NOT_FOUND`                     | Unknown id or another organization's fee / coupon |
| 409    | `FEE_PERIOD_OVERLAP`            | Overlapping active fee period                     |
| 409    | `COUPON_CODE_EXISTS`            | Duplicate coupon code                             |
| 409    | `CONFLICT`                      | Stale `expectedUpdatedAt`                         |
| 422    | `COUPON_USAGE_LIMIT_BELOW_USED` | Usage limit below the uses so far                 |

Tests: `tests/unit/fee-configuration-rules.test.ts`, `tests/integration/fee-configuration.test.ts`
(needs `TEST_DATABASE_URL`).
