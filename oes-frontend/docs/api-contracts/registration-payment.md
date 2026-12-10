# Registration-fee payment — frontend contract

**Source:** ticket "Student pays registration fee". The frontend calls exactly the five endpoints
below (`src/services/endpoints/payment-endpoints.ts`). Paths are relative to `VITE_API_BASE_URL`
(`…/api/v1`). Every request is an authenticated Student identified by the session cookie; no
student id is sent. Permissions: `payments:read` (view the page), `payments:create` (Pay Now,
coupon).

The frontend never calculates, sends or overrides an amount. It shows the backend's numbers and
treats only a backend `SUCCESS` as paid.

## Endpoints

| Method | Path                                          | Used for                                     |
| ------ | --------------------------------------------- | -------------------------------------------- |
| GET    | `/student/registration-fee`                   | Page load, refresh, window focus             |
| POST   | `/student/registration-fee/validate-coupon`   | Apply Coupon                                 |
| POST   | `/student/registration-fee/create-order`      | Pay Now / Retry Payment                      |
| POST   | `/payments/verify`                            | After the gateway reports a payment          |
| GET    | `/student/registration-fee/status/:paymentId` | Confirming state (polled every 10 s), return |

### GET `/student/registration-fee`

```jsonc
{
  "success": true,
  "data": {
    "baseAmount": 1000,
    "taxAmount": 180, // optional: missing → "Not applicable"
    "discountAmount": 0, // optional: 0 or missing → "None"
    "totalAmount": 1180, // authoritative, shown as "Total payable"
    "currency": "INR",
    "paymentStatus": "PENDING", // PENDING | SUCCESS | FAILED
    "paymentId": "PAY-1001", // OPTIONAL, see "Requests to the backend" below
    "openOrder": null, // or the unfinished attempt, see "Idempotency" under create-order
  },
}
```

### POST `/student/registration-fee/validate-coupon`

Request `{ "couponCode": "WELCOME10" }` → `{ "data": { "discountAmount": 100, "totalAmount": 1080 } }`.
Base and tax still come from the fee GET. Removing a coupon is client-side only (no API): the page
goes back to the fee GET amounts and Pay Now sends no `couponCode`.

### POST `/student/registration-fee/create-order`

Header `Idempotency-Key: <uuid>`. Body `{ "couponCode": "WELCOME10" }` or `{}` without a coupon.
Response `201` `{ "data": { "paymentId", "orderId", "amount", "currency", "gatewayKey" } }`.

How the frontend uses the key: one key per payment attempt. Repeating Pay Now after a cancelled
checkout, a refresh or a network retry sends **the same key and body**, so the backend returns the
same order.

The backend is the source of truth for the open attempt (M16): `GET /student/registration-fee`
returns `openOrder` (`paymentId`, `idempotencyKey`, `couponCode`, `amount`, `currency`,
`gatewayOrderCreated`, `createdAt`) while a CREATED or PENDING payment exists. `sessionStorage`
is only a per-tab cache:

- Same coupon as the open order → Pay Now reuses the open order's key, in any tab or device.
- Different coupon and the open order already has a gateway order → the page warns that a payment
  may be in progress elsewhere and creates a new order only after the student confirms.
- A new key is otherwise used only after `FAILED` (Retry Payment), or for a coupon change while
  the open order has no gateway order yet (nothing could have been paid).

### POST `/payments/verify`

Request `{ "paymentId", "gatewayOrderId", "gatewayPaymentId", "signature" }` (Razorpay's
`razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`). Response
`{ "data": { "paymentStatus": "SUCCESS", "accountStatus": "ACTIVE", "examAccess": true } }`.

- `SUCCESS` → confirmation screen; the session is re-read (`/auth/me`) to pick up new permissions.
- `FAILED` → failure message with Retry Payment.
- `PENDING`, or any error (network, 5xx, 4xx) → "confirming": the page polls the status endpoint and
  never shows a failure or success on its own.

### GET `/student/registration-fee/status/:paymentId`

Expected `{ "data": { "paymentStatus", "accountStatus"?, "examAccess"?, "amount"?, "currency"?,
"gatewayPaymentId"?, "paidAt"? } }`. Only `paymentStatus` is required. The optional fields fill
the confirmation screen ("Amount paid", "Transaction ID", "Paid on", "Account status", "Exam
access"); each is omitted when missing.

## Requests to the backend (not in the ticket; the frontend works without them)

1. **Amount units.** The ticket's examples use main units (`1180` = ₹1,180.00), and the frontend
   displays them that way. `docs/api-conventions.md` says money is in minor units. Please confirm
   main units for these endpoints.
2. **`paymentId` in the fee GET.** If included, a student returning on another device or tab sees
   the latest payment's details and status.
3. **Coupon error codes.** The frontend maps these `error.code` values to specific messages:
   `COUPON_INVALID` / `COUPON_NOT_FOUND`, `COUPON_EXPIRED`, `COUPON_NOT_ELIGIBLE` /
   `COUPON_INELIGIBLE`, `COUPON_EXHAUSTED` / `COUPON_USAGE_LIMIT_REACHED`. Any other 400/404/409/422
   shows "This coupon code could not be applied."
4. **Already paid or in progress.** On create-order, `409 CONFLICT` shows "Payment already in
   progress or complete" and reloads the status; checkout is not opened.
5. **CSP.** Razorpay Checkout loads `https://checkout.razorpay.com/v1/checkout.js` and opens
   Razorpay frames; allow them in the deployed Content-Security-Policy.

## Payment history and receipts (ticket "Payment receipt / invoice generation and payment history")

Page: `/app/student/payments` (STUDENT + `payments:read`; sidebar "Payments", plus links from the
dashboard's registration card and the payment success screen). PDF generation, numbering and the
automatic email are backend-only.

| Method | Path                                          | Used for                                   |
| ------ | --------------------------------------------- | ------------------------------------------ |
| GET    | `/student/payments?page=1&limit=10`           | History list (10 / 20 / 50 per page)       |
| GET    | `/student/payments/:paymentId/receipt`        | Download Receipt (expects application/pdf) |
| POST   | `/student/payments/:paymentId/resend-receipt` | Email receipt (`{ "email" }`, 202)         |

- The list reads `data.payments[]` (`paymentId`, `receiptNumber`, `amount`, `currency`, `status`,
  `paymentDate`, `receiptAvailable`) and `data.pagination` (`page`, `limit`, `total`), in the
  order sent. Statuses: `PENDING`, `SUCCESS`, `FAILED`, `REFUNDED`.
- Download is offered only when `receiptAvailable` is `true` **and** `status` is `SUCCESS`. The
  file is saved as `receipt-<receiptNumber>.pdf`. A non-PDF response is refused.
- Receipt errors: `409` → "still being prepared", `404` → "not found", `403` → "only your own".
- Resend pre-fills the email from the student profile (R8) and the student can change it.
  `429` shows the `Retry-After` wait; `202` shows "Receipt email requested".
- Status/date filters are mentioned in the ticket without parameter names, so the page does not
  send any. Please share the names if filters are wanted.
