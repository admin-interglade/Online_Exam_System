# Organization revenue dashboard API

Backend module `src/modules/organization-revenue` (prefix `/api/v1/organization-admin/revenue`).
Read-only revenue figures for an Organization Admin across all schools of the organization.
Decision record: [ADR 0016](adr/0016-organization-revenue-dashboard.md). Frontend:
`/app/organization-admin/revenue` (`features/organization-revenue/`).

Rules marked **To confirm** are assumptions awaiting finance / business sign-off. The proposed
`/api/admin/revenue/*` paths in the story were not built under that prefix: the existing
dashboards use `/api/v1/<role>/…`, so these follow suit.

## Data sources (verified)

| Source                          | Used for                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| `payments`                      | amount, refunded amount, status, purpose, school, student, currency, created / paid time, order id |
| `payment_transactions`          | CHARGE rows (gateway method, gateway transaction id); successful REFUND rows (refund amount, date) |
| `student_profiles`              | student name and **current** category                                                              |
| `schools`, `student_categories` | names, filter checks                                                                               |

**Not recorded anywhere**, so reported as unavailable with a reason code (never as zero):

| Figure                               | Reason code           |
| ------------------------------------ | --------------------- |
| Taxes collected                      | `NO_TAX_DATA`         |
| Discounts, coupons                   | `NO_DISCOUNT_DATA`    |
| Gateway settlements / reconciliation | `NO_SETTLEMENT_DATA`  |
| Offline payments                     | `NO_OFFLINE_PAYMENTS` |
| School-sponsored payments            | `NO_SPONSOR_DATA`     |
| Exam cycles (filter, trend grouping) | `NO_EXAM_CYCLES`      |
| Reversals / chargebacks              | `NO_REVERSAL_DATA`    |

No code writes payments yet (only a mock gateway exists), so in practice the figures are empty
until the payment flow is built.

## Access

`requireAccess({ anyRole: ['ORGANIZATION_ADMIN'], allPermissions: ['organization-admin-dashboard:view', 'payments:read'] })`.
Portal Admins, School Admins and students get 403; no session is 401. The organization comes
only from the session; a school-scoped session is 403. Query schemas are strict (an
`organizationId` or other unknown parameter is 400). `schoolId` / `categoryId` must belong to the
organization: otherwise 400, identical for "another organization's" and "does not exist".

## Filters (every endpoint)

| Parameter    | Meaning                                                                                                                                |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `from`, `to` | calendar days in `PUBLIC_SITE_TIME_ZONE`, both or neither, `to ≥ from`, ≤ 366 days. Default: the 30 days ending today (**to confirm**) |
| `currency`   | ISO 4217. Default: the organization's most used currency, else `INR`. Amounts of different currencies are never added                  |
| `purpose`    | `REGISTRATION_FEE` (default), `EXAM_FEE` or `ALL` (**to confirm**: the story covers registration fees)                                 |
| `schoolId`   | the payment's school (`payments.school_id`)                                                                                            |
| `categoryId` | the student's current category, or `UNASSIGNED`                                                                                        |
| `method`     | gateway method (lower-case, e.g. `upi`, `card`), or `unknown`                                                                          |

## Endpoints

| Path               | Returns                                                                                                                                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/options`         | time zone, today, default period, currencies, purposes, statuses, methods, schools, categories, availability of each widget and filter                                                                                                                      |
| `/summary`         | gross, collected count, refunds, refund count, net; taxes (unavailable); `undatedRefunds`                                                                                                                                                                   |
| `/trends`          | `?period=day\|week\|month` (default day): one point per bucket, empty buckets included                                                                                                                                                                      |
| `/by-school`       | every school of the organization (plus "no school" if any), `?sort=` `name`, `gross`, `net`, `refunds`, `collectedCount`, `pendingAmount` (`-` = descending, default `-gross`)                                                                              |
| `/by-category`     | every category plus "no category"; discounts (unavailable)                                                                                                                                                                                                  |
| `/by-payment-mode` | `ONLINE` totals and `OFFLINE` (unavailable); `INDIVIDUAL` totals and `SCHOOL_SPONSORED` (unavailable); per gateway method                                                                                                                                   |
| `/payment-status`  | every `payments.status` with count, amount, refunded amount; groups COLLECTED / PENDING / FAILED; reversals (unavailable)                                                                                                                                   |
| `/discounts`       | discounts and coupons, both unavailable                                                                                                                                                                                                                     |
| `/transactions`    | paginated payments (`page`, `pageSize` ≤ 100, `status`, `sort` = `transactionDate`, `amount`, `status`, `studentName`, `schoolName`, default `-transactionDate`) plus totals for the same filters. **Audited** (`organization-revenue.transactions.viewed`) |
| `/reconciliation`  | `status: NOT_AVAILABLE`, internal totals, `gateway: null`                                                                                                                                                                                                   |

Every response echoes `currency`, `period`, `purpose` and `timeZone`. Amounts are decimal
strings with two places (`"4700.00"`); counts are integers.

## Formulas

- **Transaction date** of a payment = `paid_at` when collected, otherwise `created_at`. Every
  payment figure selects payments by transaction date in the period. Refunds are selected by
  their own date.
- **Collected** = status `SUCCEEDED`, `PARTIALLY_REFUNDED` or `REFUNDED` (money that reached the
  organization, refunded later or not). **Pending** = `CREATED`, `PENDING`. **Failed** =
  `FAILED`, `CANCELLED`. Each payment is in exactly one group.
- **Gross revenue** = Σ `amount` of collected payments paid in the period (**to confirm**:
  amount actually charged; there is no discount or tax component to separate).
- **Refunds** = Σ `amount` of `REFUND` transactions with status `SUCCEEDED` whose `occurred_at`
  is in the period, for payments matching the filters (**to confirm**). A refund in December of a
  November payment counts in December. Failed or pending refunds never count.
- **Net revenue** = gross − refunds for the same period and filters. It can be negative.
- **Undated refunds**: payments in the period whose `amount_refunded` exceeds their successful
  refund transactions. The difference has no refund date, so it is **not** in refunds; it is
  reported separately so the gap is visible (expected to be zero).
- **Pending / failed amounts** = Σ `amount` of pending / failed payments created in the period.
  Never part of gross or net.
- **Payment method** = the method of the payment's successful CHARGE, else its latest charge
  attempt; none recorded → `unknown`.
- **Category** = the student's category today. A student whose category changed later is counted
  under the new one (**to confirm**; no category history exists).
- **Trends**: buckets are local calendar days, ISO weeks (Monday) or months; a bucket's `from` /
  `to` are clipped to the period. The sum of the points equals the summary.
- **Transactions totals**: `paidAmount` (Σ amount of collected rows) equals the summary's gross
  for the same filters; `netAmount` = paid − refunded amounts on those payments (all-time refunds
  of these payments, unlike the summary's period-based refunds).
- **Rounding**: sums are exact `numeric` in PostgreSQL and exact integer minor units in Node; no
  floating point. Any value with more than two decimals would be rounded half-up (none exist:
  columns are `numeric(12, 2)`).

## Performance and caching

- Migration `202612040005_organization_revenue_indexes`:
  `ix_payments_organization_transaction_date` on `(organization_id, coalesce(paid_at, created_at))`
  and a partial index on successful refunds by date.
- Each request runs one to four aggregate queries bounded by organization, currency and a
  period of at most 366 days; lists are paginated (≤ 100 rows).
- **No server cache.** Financial figures must reflect refunds and status changes at once, and
  the queries are bounded. The frontend keeps a 60-second client cache per filter set. If a
  server cache is added later: key by organization + all filters, TTL ≤ 60 s, and evict the
  organization's keys on any write to `payments` or `payment_transactions`.
- Not load-tested with production-sized data.

## Security

- No card, bank or gateway credential data exists in these tables; none is returned.
- The transaction list returns student names (no email, mobile or address) and is audited with
  the filters, page and row count. Aggregate endpoints return no student data and are not audited.
- Nothing in this module changes a financial record.

## To confirm with finance

1. Gross = amount charged by collected payments, by paid date.
2. Refunds by refund-completion date; net may be negative for a period.
3. Registration fees only by default; whether exam fees belong on this dashboard.
4. Default period (30 days) and default currency.
5. Category attribution by the student's current category.
6. Which data to add first: tax, discounts/coupons, offline payments, school sponsorship,
   settlement import. Each needs a data model and rules before the widgets can be enabled.
