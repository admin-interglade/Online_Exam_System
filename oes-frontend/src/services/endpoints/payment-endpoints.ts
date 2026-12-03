/**
 * Registration-fee payment endpoints — PENDING BACKEND CONFIRMATION.
 *
 * The payment API reference has not been shared with the frontend yet, and the ticket forbids
 * guessing it, so every path stays `null`. While null, the payment page shows "online payment
 * is not available yet" instead of calling a guessed URL. The frontend's proposal is in
 * docs/api-contracts/registration-payment.md; fill these in once the backend confirms.
 */
export const PAYMENT_ENDPOINTS: {
  /** GET: the student's registration-fee status, fee and latest transaction. */
  readonly registrationStatus: string | null;
  /** POST (with Idempotency-Key): creates a payment order and returns checkout instructions. */
  readonly createRegistrationOrder: string | null;
  /** POST: sends the gateway's result for server-side signature verification. */
  readonly verifyRegistrationOrder: ((orderId: string) => string) | null;
} = {
  registrationStatus: null,
  createRegistrationOrder: null,
  verifyRegistrationOrder: null,
};
