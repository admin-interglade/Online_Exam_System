# Payment management, refunds and revenue — frontend contract

**Source:** ticket "Failed/abandoned/duplicate payments and refunds". Organization Admin pages:

| Route                             | Access (backend matrix)                | Shows                                       |
| --------------------------------- | -------------------------------------- | ------------------------------------------- |
| `/app/payments/manage`            | `ORGANIZATION_ADMIN` + `payments:read` | Payment list with filters                   |
| `/app/payments/manage/:paymentId` | same; refund needs `payments:refund`   | Details, attempts, history, refunds, refund |
| `/app/reports/revenue`            | `ORGANIZATION_ADMIN` + `reports:read`  | Gross / refunds / net / pending / failed    |

Webhooks, gateway calls, abandonment timeouts, reminders and audit logging are backend-only.

## GET `/admin/payments`

Reads the ticket shape: `data.payments[]` + `data.pagination.total`. Statuses shown:
`PENDING`, `SUCCESS`, `FAILED`, `ABANDONED`, `PARTIALLY_REFUNDED`, `REFUNDED` (others by name);
refund status `NOT_APPLICABLE`, `NOT_REFUNDED`, `PARTIALLY_REFUNDED`, `REFUNDED`. Optional
`examCycleId` per row is shown when present.

**Query parameters sent** (the ticket lists the filters but not their names; please confirm):
`page`, `limit`, `paymentStatus`, `refundStatus`, `examCycleId`, `student` (name or ID),
`from`, `to` (`YYYY-MM-DD`). Empty filters are not sent.

"Retry payment": there is no admin retry API, so the list shows "Student can retry" when
`retryAllowed` is true; the student retries from their own payment page.

## GET `/admin/payments/:paymentId`

The ticket's fields plus, when present: `studentName`, `paymentDate`, `refundStatus`,
`refundAllowed`, `retryAllowed`, `capturedAmount`, `refundedAmount`, `refundableBalance`
(Event 6). Lists:

- `attemptHistory[]`: `{ attemptId | paymentId, status, amount, gatewayOrderId,
gatewayTransactionId, failureReason, createdAt }`
- `statusHistory[]` (or `timeline[]`): `{ status, at, source, note }`
- `refunds[]`: `{ refundId, amount, status (PENDING|SUCCESS|FAILED), reason, gatewayRefundId,
requestedAt, requestedBy, completedAt }`

Initiate Refund appears only when `refundAllowed` is `true` and the admin has
`payments:refund`.

## POST `/admin/payments/:paymentId/refunds`

Body `{ amount, reason, idempotencyKey }` (also sent as the `Idempotency-Key` header). The key
is `refund-<paymentId>-<uuid>` and stays the same while the amount and reason are unchanged, so
retrying after a 502 or network error never creates a second refund. The form checks: amount >
0, at most two decimals, ≤ `refundableBalance` (when provided); reason 5–500 characters. The
admin confirms before submission. The `202` answer's `refundId` and `status` are shown;
`PENDING` is shown as "Processing", never as completed.

Errors: `409` → not eligible / insufficient balance / duplicate (payment re-read); `502`,
network or timeout → "outcome not confirmed, check before retrying"; `400` → check amount and
reason; `403` → no refund permission.

## GET `/admin/reports/revenue?from&to&examCycleId`

Reads `currency`, `grossCollections`, `successfulRefunds`, `netCollections` (required) and
`pendingRefunds`, `failedRefunds` (optional). Shown as separate figures; pending and failed
refunds are labelled "not deducted". Defaults to the current month; re-read on focus and after
a refund.

## Student side (registration fee page)

- `GET /student/registration-fee/status/:paymentId`: reads `retryAllowed` and `message` (or
  `failureReason`). `ABANDONED` is shown as "Payment not completed" with the backend message;
  Retry Payment is hidden when `retryAllowed` is `false`.
- `POST /student/registration-fee/create-order` on Retry Payment sends `retryPaymentId` (the
  failed/abandoned payment) and `examCycleId` (when the fee response has one), plus the coupon.
  The response may use `gatewayOrderId` instead of `orderId`. When `checkoutRequired` is `false`
  no checkout opens; the page follows the payment's status instead.
- The retry response example has no `gatewayKey`. Razorpay Checkout needs it, so please include
  it whenever `checkoutRequired` is `true` (otherwise the student sees "Payment window
  unavailable").
