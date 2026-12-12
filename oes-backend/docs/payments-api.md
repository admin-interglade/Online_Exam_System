# Student payments and competition enrolment API

Student side of payments: the registration fee (fee, coupon, order, verification, status),
payment history and receipts, competition enrolment, the gateway webhook and a local-only dev
helper. Admin fee/coupon configuration: [fee-configuration-api.md](fee-configuration-api.md).
Admin payments, refunds and reconciliation: [admin-payments-api.md](admin-payments-api.md).
Decisions: [decisions-and-open-questions.md](decisions-and-open-questions.md) ("Student
registration-fee payments").

Frontend contracts: `oes-frontend/docs/api-contracts/registration-payment.md`,
`competition-registration.md`, and the "Student side" sections of `payment-management.md` and
`fee-configuration.md`.

Code: `src/modules/payments/` (`student-payments.*`, `exam-registrations.*`,
`payment-lifecycle.ts`, `pricing.ts`), `src/integrations/payments/` (port, mock, Razorpay).

## Rules

- **The student is the session.** No endpoint takes a student id. Another student's payment id
  is `404` (as is any id that is not a UUID).
- **Guards.** Role STUDENT plus `payments:read` (fee, status, history, receipt, resend) or
  `payments:create` (coupon, create-order, verify). Enrolment needs `students:read`. Create-order
  also requires verified contacts (`requireVerifiedContacts`).
- **Amounts are main units** as JSON numbers (`1180` = INR 1,180.00). The browser never sends an
  amount. The gateway receives integer paise.
- **The gateway decides.** The checkout callback counts only after its signature is verified,
  and the payment's state is then read from the gateway (or a verified webhook).

## Registration fee

### `GET /api/v1/student/registration-fee`

```jsonc
{
  "data": {
    "baseAmount": 1180,
    "discountAmount": 0,
    "totalAmount": 1180,
    "currency": "INR",
    "paymentStatus": "PENDING", // PENDING | SUCCESS | FAILED | REFUNDED
    "paymentId": "uuid", // latest payment (the paid one when there is one), or null
    "examCycleId": "2026-27", // from the fee configuration; null for the default fee
  },
}
```

Fee: the ACTIVE fee configuration of the student's category valid today (organization time
zone), latest `effective_from` first; else the `payments.registration-fee` setting; else
`404 FEE_NOT_CONFIGURED`. `taxAmount` is omitted (no tax data).

`paymentStatus`: SUCCESS when a SUCCEEDED / PARTIALLY_REFUNDED fee exists, else the latest
attempt (CREATED/PENDING → PENDING, FAILED/CANCELLED → FAILED, REFUNDED → REFUNDED), else
PENDING.

### `POST /api/v1/student/registration-fee/validate-coupon`

Body `{ "couponCode": "WELCOME10", "examCycleId"?: "2026-27" }` →
`{ data: { couponCode, discountType, baseAmount, discountAmount, totalAmount, currency } }`.
Nothing is reserved. Rate limited (30 per 10 min per IP).

| Status | Code                         | When                                                         |
| ------ | ---------------------------- | ------------------------------------------------------------ |
| 404    | `COUPON_NOT_FOUND`           | Unknown code, or another organization's                      |
| 422    | `COUPON_EXPIRED`             | Inactive, or today outside `valid_from..valid_to`            |
| 422    | `COUPON_NOT_ELIGIBLE`        | Restricted to other schools; FLAT coupon in another currency |
| 409    | `COUPON_USAGE_LIMIT_REACHED` | `used_count >= usage_limit`                                  |

Codes are case-insensitive. PERCENTAGE discounts round half-up to the paisa; the discount is
capped so the total is at least 1.00.

### `POST /api/v1/student/registration-fee/create-order`

Header `Idempotency-Key` (8–128 of `[A-Za-z0-9_.:-]`, required, else `400`). Body
`{ couponCode?, retryPaymentId?, examCycleId? }`. Response `201`:

```jsonc
{
  "data": {
    "paymentId": "uuid",
    "orderId": "order_…", // also as gatewayOrderId
    "gatewayOrderId": "order_…",
    "amount": 1062,
    "currency": "INR",
    "gatewayKey": "rzp_live_…", // public checkout key
    "checkoutRequired": true,
  },
}
```

- The same key returns the same payment and order (`201`). The same key with a different coupon
  is `409 CONFLICT`; a key whose attempt ended (FAILED/CANCELLED) is `409 CONFLICT`.
- A new key cancels the student's older CREATED/PENDING attempt (event `SYSTEM`, "superseded").
- `409 PAYMENT_ALREADY_COMPLETED` when the fee is already paid.
- `retryPaymentId` must be the student's FAILED or CANCELLED payment (else `404` / `409`); it
  is stored in `retry_of_payment_id`.
- The decision runs in one transaction with the student row locked `FOR UPDATE`. The gateway
  order is created after commit (receipt and idempotency key = payment id). If the gateway does
  not answer: `502 UPSTREAM_ERROR`, the payment stays CREATED, and a retry with the same key
  completes it.

### `POST /api/v1/payments/verify`

Body `{ paymentId, gatewayOrderId, gatewayPaymentId, signature }` (Razorpay's
`razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`) →
`{ data: { paymentStatus, accountStatus, examAccess } }`.

- Wrong or missing signature, or an order that is not the payment's: `400
PAYMENT_SIGNATURE_INVALID` (audited, payment unchanged).
- Then `fetchPayment` from the gateway: `captured` with the same amount and currency → SUCCESS;
  `failed` → FAILED (failure code and message kept); `authorized` / `created` → PENDING.
- Gateway or network error → `paymentStatus: "PENDING"`; the frontend polls the status endpoint.
- `examAccess` is true when the account is ACTIVE.

### `GET /api/v1/student/registration-fee/status/:paymentId`

```jsonc
{
  "data": {
    "paymentId": "uuid",
    "paymentStatus": "SUCCESS", // PENDING | SUCCESS | FAILED | ABANDONED
    "accountStatus": "ACTIVE",
    "examAccess": true,
    "amount": 1062,
    "currency": "INR",
    "gatewayPaymentId": "pay_…",
    "paidAt": "2026-12-09T05:30:00.000Z",
    "receiptNumber": "RCPT-2026-001001",
    "retryAllowed": false, // FAILED/ABANDONED and no paid fee
    "message": null, // failure reason, or "Payment not completed…" for ABANDONED
  },
}
```

While the payment is open (CREATED/PENDING with an order) the endpoint asks the gateway
(`fetchOrderPayments`) at most once per 10 s per payment and applies a capture or failure.
Mapping: CREATED/PENDING → PENDING, SUCCEEDED/PARTIALLY_REFUNDED → SUCCESS, FAILED/REFUNDED →
FAILED, CANCELLED → ABANDONED.

## SUCCESS and FAILED transitions (`payment-lifecycle.ts`)

One function each, used by verify, the status re-check, the webhook and admin reconciliation.
Each runs in one transaction with the payment row locked `FOR UPDATE` and is idempotent.

SUCCESS: status SUCCEEDED, `paid_at`, `provider_payment_id`, receipt number
`RCPT-<year>-<lpad(nextval('payment_receipt_number_seq'), 6)>`; `payment_transactions` CHARGE
SUCCEEDED (unique on the gateway payment id); `payment_events`; coupon redemption and
`coupons.used_count + 1`; account PENDING_PAYMENT → ACTIVE (`activateStudentAfterFeePayment`,
auth module); the student's PENDING_PAYMENT `exam_registrations` → CONFIRMED. After commit: audit
`payments.payment.succeeded` and the receipt email (`PAYMENT_SUCCESS` template, best effort).

- Accepted from any unpaid state (a FAILED or CANCELLED attempt can still be captured).
- Amount or currency differs: not applied, logged, audited `payments.payment.amount-mismatched`.
- Another registration fee already paid: only the transaction and an event are recorded (refund
  needed), audited `payments.payment.duplicate-captured`.

FAILED: only from CREATED/PENDING; failure code and message, CHARGE FAILED transaction, event,
audit `payments.payment.failed`.

## History and receipts

### `GET /api/v1/student/payments?page=1&limit=10`

`limit` 1–100 (default 10). Latest first.

```jsonc
{
  "data": {
    "payments": [
      {
        "paymentId": "uuid",
        "receiptNumber": "RCPT-2026-001001", // null until paid
        "amount": 1062,
        "currency": "INR",
        "status": "SUCCESS", // PENDING | SUCCESS | FAILED | REFUNDED (CANCELLED → FAILED)
        "paymentDate": "2026-12-09T05:30:00.000Z", // paid_at, else created_at
        "receiptAvailable": true,
      },
    ],
    "pagination": { "page": 1, "limit": 10, "total": 3 },
  },
}
```

### `GET /api/v1/student/payments/:paymentId/receipt`

`application/pdf`, `Content-Disposition: attachment; filename="receipt-RCPT-2026-001001.pdf"`.
Rendered on demand with pdfkit: organization, receipt number, date (organization time zone),
student, school, payment reference, gateway transaction id, method, fee, coupon discount, total.
`409 RECEIPT_NOT_READY` unless the payment is SUCCEEDED/PARTIALLY_REFUNDED with a receipt
number; `404` for another student's payment.

### `POST /api/v1/student/payments/:paymentId/resend-receipt`

Body `{ "email": "…" }` (any valid address) → `202 { data: { paymentId, status: "QUEUED" } }`.
Queues a `PAYMENT_SUCCESS` email (receipt number and amount) through the email-notifications
module. `429 RATE_LIMITED` with `Retry-After` within 60 s of the previous receipt email of the
payment, and above 10 requests per 10 min per IP. `409 RECEIPT_NOT_READY`; `503` when no active
`PAYMENT_SUCCESS` template exists. Audited `payments.receipt.resent` (masked address).

## Competition enrolment

### `POST /api/v1/student/exams/:examId/registrations`

```jsonc
{
  "parentGuardianName": "Ravi Rao", // ≤ 120
  "email": "kavya@example.com",
  "mobile": "+919876543210", // 7–15 digits, separators removed
  "address": {
    "line": "12 Lake Road", // ≤ 300
    "city": "Pune", // ≤ 80
    "region": "Maharashtra", // ≤ 80
    "postalCode": "411001", // 3–10 of [A-Za-z0-9 -]
  },
}
```

`201 { data: { registrationId, examId, status } }`, status `CONFIRMED` (confirmed now) when the
registration fee is already paid, else `PENDING_PAYMENT` (confirmed by the SUCCESS transition).

| Status | Code                 | When                                                                                 |
| ------ | -------------------- | ------------------------------------------------------------------------------------ |
| 400    | `VALIDATION_FAILED`  | `details[].field` e.g. `body.address.postalCode`                                     |
| 404    | `NOT_FOUND`          | Exam missing, another organization's, not published, or registration window not open |
| 403    | `FORBIDDEN`          | The exam is for another student category                                             |
| 409    | `ALREADY_REGISTERED` | A registration row (any status) exists for this exam and student                     |

The registration window comes from the exams module (`ExamsService.findPublicExam`,
`registration-open`). Guardian, contact and address are stored on the registration only; the
profile is not changed. Audited `payments.exam-registration.created`.

## Webhook: `POST /api/v1/webhooks/payments/:gateway`

Public (no session); authenticated by the gateway's signature over the raw body
(`PaymentGateway.parseWebhook`). `:gateway` must be the configured provider (`razorpay`), else
`404`; a missing or wrong signature is `401`.

- Razorpay: `X-Razorpay-Signature` = hex HMAC-SHA256 of the raw body with
  `RAZORPAY_WEBHOOK_SECRET`; `X-Razorpay-Event-Id` is the de-duplication key; events older than
  48 h are refused.
- `payment.captured` and `order.paid` → SUCCESS; `payment.failed` → FAILED. Other events and
  unknown orders are acknowledged and ignored.
- De-duplicated on the event id (stored as `payment_transactions.provider_event_id`, plus an
  in-process claim for concurrent deliveries); the transitions are idempotent anyway.
- Response `200 { data: { received: true, duplicate, applied } }`.

Configure the Razorpay dashboard webhook URL as
`https://<api-host>/api/v1/webhooks/payments/razorpay` with the three events above.

## Local development: completing a mock checkout

`POST /__dev/payments/orders/:orderId/complete` with `{ "outcome": "captured" | "failed" }`
returns `{ orderId, paymentId, signature }`: exactly what the browser callback would send to
`/api/v1/payments/verify`. Registered only when `APP_ENV=local` and `PAYMENTS_PROVIDER=mock`
(like `/__dev/outbox`). Mock orders live in memory and disappear when the server restarts.

```bash
# after create-order returned orderId and paymentId:
curl -s -X POST localhost:8080/__dev/payments/orders/$ORDER/complete \
  -H 'content-type: application/json' -d '{"outcome":"captured"}'
```

## Configuration

| Variable                  | Default        | Notes                                                                       |
| ------------------------- | -------------- | --------------------------------------------------------------------------- |
| `PAYMENTS_PROVIDER`       | `mock`         | `mock` or `razorpay`. `mock` is refused in staging and production           |
| `RAZORPAY_KEY_ID`         |                | Required with `razorpay`; also the public checkout key (`gatewayKey`)       |
| `RAZORPAY_KEY_SECRET`     |                | Required with `razorpay` (Secrets Manager); API auth and checkout signature |
| `RAZORPAY_WEBHOOK_SECRET` |                | Required with `razorpay` (Secrets Manager); webhook signature               |
| `PUBLIC_SITE_TIME_ZONE`   | `Asia/Kolkata` | "Today" for fee periods and coupons; receipt dates and number year          |

The Content-Security-Policy of the frontend host must allow Razorpay Checkout
(`https://checkout.razorpay.com`).
