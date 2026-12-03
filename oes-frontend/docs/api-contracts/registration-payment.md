# Registration-fee payment — frontend proposal (pending the approved payment API)

**Status:** the approved payment API reference has not been shared with the frontend, and the
ticket forbids guessing it. So `src/services/endpoints/payment-endpoints.ts` keeps every path
`null`, and the payment page says "Online payment is not available yet". Once the backend confirms
its API, fill in those paths (and adjust `src/services/payments/payment-service.ts` if the shapes
differ). Below is the shape the UI is built for.

All requests: authenticated Student, identified by the session cookie only (no student id).
Permissions in the matrix: `payments:read` (view), `payments:create` (pay).

## 1. Status — `GET` (proposed `/api/v1/student/payments/registration`)

```jsonc
{
  "data": {
    "status": "DUE", // DUE | PENDING | PAID | FAILED | REFUNDED | PARTIALLY_REFUNDED | SPONSORED | EXEMPT
    "fee": { "amountMinor": 49900, "currency": "INR" }, // configured fee; null when none applies
    "canPay": true, // backend decides whether Pay Now is offered
    "retryAllowed": false, // after FAILED: may the student try again?
    "sponsorName": null, // e.g. "Demo Public School" when SPONSORED
    "latestTransaction": {
      // or null
      "reference": "OES-PAY-0001",
      "gatewayReference": "pay_ABC123", // or null
      "amount": { "amountMinor": 49900, "currency": "INR" },
      "paidAt": "2026-12-03T10:00:00Z", // or null
      "status": "SUCCEEDED", // payments.status
      "receiptUrl": "/api/v1/student/payments/OES-PAY-0001/receipt", // in-app path or https URL; or null
    },
  },
}
```

The frontend never decides sponsorship, exemption or payment completion; it shows these values.

## 2. Create order — `POST` with `Idempotency-Key` header (proposed `/api/v1/student/payments/registration/orders`)

Body `{}`. The fee comes from server configuration, never from the browser. One idempotency key
per Pay Now attempt.

```jsonc
{
  "data": {
    "orderId": "uuid", // OES order id
    "amount": { "amountMinor": 49900, "currency": "INR" },
    "checkout": { "provider": "razorpay", "keyId": "rzp_live_…", "providerOrderId": "order_…" },
    // or, for hosted checkout pages (PayU, Stripe Checkout):
    // "checkout": { "provider": "redirect", "url": "https://…" }
  },
}
```

`keyId` is the gateway's **public** key; secret keys stay on the server.

## 3. Verify — `POST` (proposed `/api/v1/student/payments/registration/orders/{orderId}/verify`)

Body `{ "gatewayResult": { …the gateway's callback fields… } }`, e.g. for Razorpay
`razorpay_payment_id`, `razorpay_order_id`, `razorpay_signature`. The backend verifies the
signature (and should also rely on the gateway webhook). Response: the same shape as (1).

## How the UI behaves

| Situation                   | UI                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------ |
| `DUE` + `canPay`            | Pay Now (needs `payments:create`). One attempt at a time; repeated clicks ignored.         |
| Gateway success callback    | Sent to verify; the page then re-reads (1). "Paid" appears only when (1) says `PAID`.      |
| Verify fails (network etc.) | "We could not confirm your payment yet" + **Check payment status**. Never shown as paid.   |
| Student closes checkout     | "Payment cancelled"; nothing changes.                                                      |
| Gateway decline             | "Payment not completed"; retry stays available.                                            |
| Hosted checkout redirect    | Browser goes to the https URL; on return the page re-reads (1). The return proves nothing. |
| `PENDING`                   | "Confirming" + Check payment status.                                                       |
| `FAILED`                    | Try payment again only when `retryAllowed`.                                                |
| `SPONSORED` / `EXEMPT`      | Status message, never Pay Now.                                                             |
| `PAID`                      | Transaction details from `latestTransaction`; receipt link only when `receiptUrl` is safe. |

## Gateway notes

- Gateway code is isolated in `src/features/payments/gateways/` (one adapter per provider). Razorpay
  Standard Checkout and a generic hosted-redirect adapter exist; PayU/Stripe hosted pages use the
  redirect adapter. Payment methods (UPI, cards, net banking, wallets) are configured in the gateway
  account/order, not in the frontend.
- Razorpay loads `https://checkout.razorpay.com/v1/checkout.js`; allow it (and its frames) in the
  Content-Security-Policy of the deployed frontend.
- The frontend never sees card data or secrets, and logs nothing about payments.
