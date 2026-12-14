import type { PaymentGateway } from '../integrations/payments/payment-gateway.js';

import { instrumentService } from './instrument.js';
import { M } from './metric-names.js';

/** Gateway calls: a span and a latency histogram per call, labelled with the provider only. */
export function instrumentPaymentGateway(gateway: PaymentGateway): PaymentGateway {
  const labels = { provider: gateway.provider };
  const spec = (name: string) => ({
    span: `payment.gateway.${name}`,
    duration: M.paymentGatewayDuration,
    durationLabels: labels,
  });
  return instrumentService(gateway, {
    createOrder: spec('create-order'),
    fetchPayment: spec('fetch-payment'),
    fetchOrderPayments: spec('fetch-order-payments'),
    createRefund: spec('create-refund'),
    fetchRefund: spec('fetch-refund'),
    listPayments: spec('list-payments'),
  });
}
