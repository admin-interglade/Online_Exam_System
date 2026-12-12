import { env } from '@/app/configuration/env';
import { http } from '@/services/api/api-client';
import { parseEnvelope, record, text } from '@/services/api/response-narrowing';
import { type GatewayPaymentResult } from '@/types/payments';

/*
 * LOCAL DEVELOPMENT ONLY. The backend's mock gateway exposes
 * `POST /__dev/payments/orders/:orderId/complete` { outcome } and answers with exactly the values
 * Razorpay's checkout hands to the browser. The route is not under `/api/v1`, so its origin is
 * taken from the API base URL. This module is loaded only through the dev gateway's dynamic
 * import, which production builds drop.
 */

export type DevCheckoutOutcome = 'captured' | 'failed';

export function devCompleteUrl(orderId: string, apiBaseUrl: string = env.apiBaseUrl): string {
  const origin = new URL(apiBaseUrl, window.location.href).origin;
  return `${origin}/__dev/payments/orders/${encodeURIComponent(orderId)}/complete`;
}

/** Asks the mock gateway to settle the order; resolves with the "callback" values. */
export async function completeDevOrder(
  orderId: string,
  outcome: DevCheckoutOutcome,
): Promise<GatewayPaymentResult> {
  const payload = await http.post<unknown>(devCompleteUrl(orderId), { outcome });
  return parseEnvelope(payload, 'dev checkout', (data) => {
    const raw = record(data);
    return {
      gatewayOrderId: text(raw.orderId),
      gatewayPaymentId: text(raw.paymentId),
      signature: text(raw.signature),
    };
  });
}
