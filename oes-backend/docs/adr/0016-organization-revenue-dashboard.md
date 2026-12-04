# 0016. Organization revenue dashboard: existing payment data only, unavailable is not zero

- Status: Proposed (2026-12-04). The formulas marked "to confirm" in
  [organization-revenue-api.md](../organization-revenue-api.md) await finance sign-off.
- Context: the Organization Admin "Revenue Dashboard" story (revenue summary, trends, breakdowns,
  payment status, discounts, transactions, gateway reconciliation).

## Context

The story assumes tax, discount, coupon, offline-payment, school-sponsorship and gateway
settlement data. The schema has `payments` (amount, refunded amount, status, purpose, school,
student, currency, paid time) and `payment_transactions` (charges and refunds with gateway ids and
method), nothing else; no code writes payments yet. Financial rules (gross vs net, refund dating,
tax treatment) are not defined by the business.

## Decision

1. **Build on existing data only** (product decision, 2026-12-04). No new financial tables or
   columns until finance defines the rules.
2. **Unavailable is explicit.** Taxes, discounts/coupons, reconciliation, offline and
   school-sponsored payments, reversals and exam cycles are returned as
   `{ available: false, reason, message }`; the UI shows "not available" and why, never 0.
3. **One currency per request**, chosen by `currency` (default: most used). Amounts are never
   summed across currencies.
4. **Dates.** Payments are dated by their transaction date (`coalesce(paid_at, created_at)`);
   refunds by their successful REFUND transaction. Refunded amounts without such a record are
   surfaced as "undated refunds" rather than assigned an invented date.
5. **Money stays exact**: sums in PostgreSQL `numeric`, arithmetic in Node with BigInt minor
   units, decimal strings on the wire.
6. **Separate module** `organization-revenue` at `/api/v1/organization-admin/revenue`, one endpoint
   per widget, `ORGANIZATION_ADMIN` role plus `organization-admin-dashboard:view` and
   `payments:read` (no new permission). Strict schemas; filters naming a school or category are
   checked against the session's organization.
7. **Transaction list is audited**; aggregates are not (no personal data).
8. **No server cache**; an expression index on `(organization_id, coalesce(paid_at, created_at))`
   and a partial index on successful refunds.

## Consequences

- The dashboard is truthful today and empty until payments are recorded.
- Enabling a widget later is additive: add the data, compute it, flip `available`.
- Reconciliation needs a settlement import (gateway report format, matching keys, fee and timing
  rules) designed with finance; this ADR does not attempt it.

## Alternatives rejected

- **Add tax/discount/settlement schema now with assumed rules**: financial figures built on
  guesses would be worse than none.
- **Return zeros for missing data**: reads as "no tax collected", which is false.
- **Date refunds by the payment date**: moves refunds into the wrong period and breaks
  period-over-period comparison.
