/**
 * Registration-fee payment. Shapes PROPOSED by the frontend, PENDING BACKEND CONFIRMATION
 * (docs/api-contracts/registration-payment.md). The backend is the only authority on whether a
 * fee is paid; nothing here is ever decided by the browser or the gateway redirect.
 */

/** Integer minor units + ISO 4217 currency (oes-backend docs/api-conventions.md). */
export interface PaymentMoney {
  amountMinor: number;
  currency: string;
}

export type RegistrationPaymentStatus =
  | 'DUE'
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED'
  | 'SPONSORED'
  | 'EXEMPT';

export interface PaymentTransaction {
  /** OES payment reference shown to the student. */
  reference: string;
  /** The gateway's payment id, when the backend chooses to show it. */
  gatewayReference: string | null;
  amount: PaymentMoney;
  /** ISO 8601 instant; null until paid. */
  paidAt: string | null;
  /** Mirrors `payments.status`. */
  status:
    | 'CREATED'
    | 'PENDING'
    | 'SUCCEEDED'
    | 'FAILED'
    | 'CANCELLED'
    | 'PARTIALLY_REFUNDED'
    | 'REFUNDED';
  /** In-app path or https URL of the receipt; null when no receipt is available. */
  receiptUrl: string | null;
}

export interface RegistrationPayment {
  status: RegistrationPaymentStatus;
  /** The configured registration fee; null when none applies (sponsored, exempt). */
  fee: PaymentMoney | null;
  /** True only when the backend allows starting a payment now. */
  canPay: boolean;
  /** True when a failed payment may be retried. */
  retryAllowed: boolean;
  /** Who pays for a school-sponsored student, e.g. the school's name. */
  sponsorName: string | null;
  latestTransaction: PaymentTransaction | null;
}

/** What the gateway's checkout needs, as returned by the backend's order creation. */
export type CheckoutInstructions =
  | {
      provider: 'razorpay';
      /** Public key id (never a secret). */
      keyId: string;
      providerOrderId: string;
    }
  | {
      /** Hosted checkout page (e.g. PayU, Stripe Checkout): the browser is sent there. */
      provider: 'redirect';
      url: string;
    };

export interface PaymentOrder {
  /** OES order id; used to verify the result with the backend. */
  orderId: string;
  amount: PaymentMoney;
  checkout: CheckoutInstructions;
}
