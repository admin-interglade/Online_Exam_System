# Admin payment management, refunds, revenue report and reconciliation

Organization Admin APIs for the tickets "Failed/abandoned/duplicate payments and refunds" and
"Payment webhooks and daily reconciliation". Frontend contracts:
`oes-frontend/docs/api-contracts/payment-management.md` and `payment-reconciliation.md`.

Code: `src/modules/payments/admin-payments.*`, `payment-reconciliation.*`, `payment-jobs.ts`.
Tables: migration `202612090001` (`payment_refunds`, `payment_events`,
`payment_reconciliation_runs`, `payment_reconciliation_mismatches`); permission migration
`202612090002`.

## Access

Every route is Organization Admin only (role check plus permission). The organization comes from
the session; no route takes an organization id. A payment or run of another organization is a
`404`.

| Route                                                         | Permission           |
| ------------------------------------------------------------- | -------------------- |
| `GET /api/v1/admin/payments`                                  | `payments:read`      |
| `GET /api/v1/admin/payments/:paymentId`                       | `payments:read`      |
| `POST /api/v1/admin/payments/:paymentId/refunds`              | `payments:refund`    |
| `GET /api/v1/admin/reports/revenue`                           | `reports:read`       |
| `GET /api/v1/admin/payments/reconciliation`                   | `payments:reconcile` |
| `GET /api/v1/admin/payments/reconciliation/:runId/mismatches` | `payments:reconcile` |
| `POST /api/v1/admin/payments/reconciliation/run`              | `payments:reconcile` |

`payments:reconcile` is new (Organization Admin only).

## Conventions

- Amounts are **main units** as JSON numbers (`1180.5`), as the frontend contract reads them.
  Internally every calculation uses integer minor units (`money.ts`).
- Filter dates are `YYYY-MM-DD` calendar days in the organization time zone
  (`PUBLIC_SITE_TIME_ZONE`); `to` is inclusive. Instants are ISO-8601 UTC.
- Status mapping (stored → shown): `CREATED`/`PENDING` → `PENDING`, `SUCCEEDED` → `SUCCESS`,
  `FAILED` → `FAILED`, `CANCELLED` → `ABANDONED`, `PARTIALLY_REFUNDED`, `REFUNDED`.
- `refundStatus`: `NOT_APPLICABLE` (not paid), `NOT_REFUNDED`, `PARTIALLY_REFUNDED`, `REFUNDED`.
- `refundableBalance` = amount − refunded − PENDING refunds (never below 0).
  `refundAllowed` = status `SUCCEEDED`/`PARTIALLY_REFUNDED` and balance > 0.
  `retryAllowed` = status `FAILED`/`CANCELLED` and the student has no `SUCCEEDED` /
  `PARTIALLY_REFUNDED` payment for the same fee (same purpose and exam registration). The student
  retries from their own page; there is no admin retry.

## GET /admin/payments

Query: `page` (default 1), `limit` (default 20, max 100), `paymentStatus`, `refundStatus`,
`examCycleId`, `student` (case-insensitive match on name, email or mobile; exact on a student
id), `from`, `to` (on the payment date: `paid_at`, else `created_at`). Unknown parameters → 400.

```jsonc
{
  "data": {
    "payments": [
      {
        "paymentId": "…",
        "studentId": "…",
        "studentName": "Asha K",
        "purpose": "REGISTRATION_FEE",
        "amount": 1180,
        "currency": "INR",
        "paymentStatus": "SUCCESS",
        "refundStatus": "NOT_REFUNDED",
        "gatewayOrderId": "order_…",
        "gatewayTransactionId": "pay_…",
        "failureReason": null,
        "paymentDate": "2026-12-08T06:30:00.000Z",
        "createdAt": "…",
        "examCycleId": "2026-27",
        "receiptNumber": "RCPT-2026-001001",
        "retryAllowed": false,
        "refundAllowed": true,
      },
    ],
    "pagination": { "page": 1, "limit": 20, "total": 41 },
  },
}
```

Newest first (payment date, then id).

## GET /admin/payments/:paymentId

The list fields plus `capturedAmount` (0 unless paid), `refundedAmount`, `pendingRefundAmount`,
`refundableBalance`, and:

- `attemptHistory[]`: the student's other payments for the same fee (same purpose and exam
  registration, which includes the `retry_of_payment_id` chain), oldest first:
  `{ attemptId, paymentId, status, amount, currency, gatewayOrderId, gatewayTransactionId,
failureReason, createdAt }`.
- `statusHistory[]` from `payment_events`: `{ status, at, source, note }`. Payment statuses are
  mapped as above; refund events appear as `REFUND_REQUESTED` / `REFUND_FAILED`.
- `refunds[]`: `{ refundId, amount, currency, status (PENDING|SUCCESS|FAILED), reason,
gatewayRefundId, failureReason, requestedAt, requestedBy (name), completedAt }`.

## POST /admin/payments/:paymentId/refunds

Body `{ "amount": 180.5, "reason": "…", "idempotencyKey": "refund-<paymentId>-<uuid>" }`, plus
optionally the `Idempotency-Key` header (it must equal the body key → else 400). Rules: amount

> 0 with at most two decimals; reason 5–500 characters (trimmed); key 8–160 of
> `A-Z a-z 0-9 _ . : -`.

1. Same `(payment, idempotencyKey)` as before → the existing refund (`200`, or `202` while it is
   still PENDING); no second gateway call. Same key with a different amount → `409 CONFLICT`.
2. In one transaction: lock the payment `FOR UPDATE`; status must be `SUCCEEDED` or
   `PARTIALLY_REFUNDED` and have a gateway payment id (else `409 PAYMENT_NOT_REFUNDABLE`);
   amount ≤ refundable balance (else `409 REFUND_EXCEEDS_BALANCE`, detail gives the maximum);
   insert `payment_refunds` (PENDING) and a `REFUND_REQUESTED` event; commit. Audit
   `payments.refund.requested`.
3. Call `gateway.createRefund` with idempotency key = the refund row id.
   - `processed` → refund SUCCESS; `payments.amount_refunded` += amount; status
     `PARTIALLY_REFUNDED` / `REFUNDED`; `payment_transactions` REFUND SUCCEEDED
     (`provider_transaction_id` = gateway refund id; revenue reporting reads these); event with
     source ADMIN; audit `payments.refund.succeeded`.
   - `pending` → stays PENDING (gateway refund id stored); the re-check job settles it.
   - `failed` → FAILED with `failure_reason`; audit `payments.refund.failed`.
   - Gateway or network error → `502 UPSTREAM_ERROR`; the refund stays PENDING for the re-check
     job (the frontend shows "outcome not confirmed").

Response `202 { data: { refundId, paymentId, amount, currency, status } }`.

## GET /admin/reports/revenue?from&to&examCycleId

Default window: the whole current month in the organization time zone. Give both `from` and `to`
or neither (≤ 366 days). Currency: the organization's most used payment currency (INR when there
is none); other currencies are not added in.

```jsonc
{
  "data": {
    "currency": "INR",
    "from": "2026-12-01",
    "to": "2026-12-31",
    "timeZone": "Asia/Kolkata",
    "examCycleId": null,
    "grossCollections": 118000,
    "successfulRefunds": 1180,
    "netCollections": 116820,
    "pendingRefunds": 500,
    "failedRefunds": 0,
  },
}
```

- gross = payments `SUCCEEDED`/`PARTIALLY_REFUNDED`/`REFUNDED` with `paid_at` in the window;
- successfulRefunds = `payment_refunds` SUCCESS with `completed_at` in the window;
- pendingRefunds = PENDING with `requested_at` in the window (not deducted);
- failedRefunds = FAILED with `completed_at` (else `requested_at`) in the window (not deducted);
- net = gross − successfulRefunds. `examCycleId` filters on the payment's cycle.

Refunds recorded before `payment_refunds` existed (only a REFUND transaction) are not counted
here; the revenue dashboard (`/organization-admin/revenue`) still reads them.

## Reconciliation

### GET /admin/payments/reconciliation?page&pageSize

Standard paginated envelope, latest first:

```jsonc
{
  "data": [
    {
      "id": "…",
      "status": "PARTIAL",
      "trigger": "SCHEDULED",
      "executedAt": "2026-12-09T00:01:00.000Z",
      "createdAt": "…",
      "periodStart": "2026-12-08",
      "periodEnd": "2026-12-08",
      "totals": {
        "processed": 120,
        "matched": 117,
        "mismatched": 3,
        "missing": 1,
        "unresolved": 3,
      },
      "amountDiscrepancy": { "amount": 1180, "currency": "INR" },
      "errors": [],
      "warnings": [],
    },
  ],
  "meta": { "pagination": { "page": 1, "pageSize": 20, "totalItems": 41, "totalPages": 3 } },
}
```

`unresolved` = the run's mismatches whose investigation status is not `RESOLVED`.
`executedAt` is null until the worker picks the run up.

### GET /admin/payments/reconciliation/:runId/mismatches?page&pageSize

`{ id, type, missingFrom, internalReference (our payment id), gatewayReference, internalAmount,
gatewayAmount, currency, internalStatus (admin status), gatewayStatus (gateway wording),
detectedAt, investigationStatus, reason, resolutionNotes }`. No resolve API yet.

### POST /admin/payments/reconciliation/run

Body `{}`, header `Idempotency-Key` required (400 without). Reconciles **yesterday** in the
organization time zone.

- Same key → the same run (`202` while in progress, `200` afterwards).
- A manual run created less than 60 s ago → `429 RATE_LIMITED` with `Retry-After`.
- Another run IN_PROGRESS for the organization → `409 RECONCILIATION_IN_PROGRESS` (also when the
  partial unique index catches a race).
- Else `202 { data: { runId, status: "IN_PROGRESS" } }`; audit
  `payments.reconciliation.requested`.

### Matching rules (`payment-reconciliation.rules.ts`, pure)

The worker lists the gateway's payments created in the period (`listPayments`), ignores those
that belong to another organization's payments, loads our payments created or paid in the period
(plus those the listing names and the same students' kept registration fees), and looks up
individually (`fetchPayment`, at most 200) our paid payments the listing lacks.

| Type                  | When                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------- |
| `MISSING_TRANSACTION` | `INTERNAL`: gateway captured, we have no paid payment for it (or no payment at all)          |
|                       | `GATEWAY`: we hold it as paid (in the period), the gateway has no payment for it             |
| `STATUS_MISMATCH`     | we hold it as paid but the gateway's payment is not captured; or the refunded amounts differ |
| `AMOUNT_MISMATCH`     | captured amount or currency differs from ours                                                |
| `DUPLICATE`           | two captured gateway payments for one order; two kept registration fees of one student       |

Matching is by `provider_payment_id`, else `provider_order_id`. `processed` counts compared
payments; `matched` those without a mismatch; `amountDiscrepancy` = |gateway captured − our
collected| over the compared payments. Status: `SUCCESS` (no mismatch, no error), `PARTIAL`
(mismatches or individual lookup errors), `FAILED` (the run could not complete after 3
attempts). Gateway payments that match no organization appear as `MISSING_TRANSACTION`
(INTERNAL) with a warning: with one gateway account per platform, they are reported to every
organization.

## Background jobs (`AppModule.jobs`, polled when `JOBS_ENABLED`)

| Job                                | What it does                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `payment-reconciliation-scheduler` | One `SCHEDULED` run per active organization per day for yesterday (`idempotency_key = scheduled-<today>`, insert `on conflict do nothing`; skipped while a run is in progress and retried at the next poll).                                                                                                                                           |
| `payment-reconciliation`           | Claims one IN_PROGRESS run (`FOR UPDATE SKIP LOCKED`, `locked_at`, `attempts + 1`; a lock older than 10 min is reclaimed), runs the matcher, replaces the run's mismatches and writes totals in one transaction. Errors release the run; after 3 attempts it is FAILED.                                                                                |
| `payment-refund-recheck`           | Claims one PENDING refund not touched for 1 minute (`updated_at` lease, `SKIP LOCKED`): `fetchRefund`, or `createRefund` again with the same idempotency key when the first call never answered, then settles it as above (source SYSTEM).                                                                                                             |
| `payment-abandonment`              | Claims one CREATED/PENDING registration fee older than 30 minutes (re-checked at most every 5 minutes): `fetchOrderPayments`; captured → the SUCCESS transition of `payment-lifecycle.ts`; authorized → checked again later; otherwise CANCELLED with a `payment_events` row (source SYSTEM, note `abandoned`) and audit `payments.payment.abandoned`. |

Audit actions: `payments.refund.requested|succeeded|failed`, `payments.payment.abandoned`,
`payments.reconciliation.requested|scheduled|completed|failed`.

## Error codes

| Code                         | Status | When                                                   |
| ---------------------------- | ------ | ------------------------------------------------------ |
| `REFUND_EXCEEDS_BALANCE`     | 409    | Refund amount above the refundable balance             |
| `PAYMENT_NOT_REFUNDABLE`     | 409    | Payment not paid / fully refunded / no gateway payment |
| `RECONCILIATION_IN_PROGRESS` | 409    | Another run of the organization is in progress         |
| `UPSTREAM_ERROR`             | 502    | Refund not confirmed by the gateway (stays PENDING)    |
| `RATE_LIMITED`               | 429    | Manual reconciliation requested less than 1 minute ago |
