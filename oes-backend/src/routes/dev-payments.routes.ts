import { z } from 'zod';

import type { AppDependencies } from '../app.js';
import { AppError } from '../common/errors/app-error.js';
import type { ApiRouter } from '../common/http/api-router.js';
import { isProviderError } from '../integrations/errors.js';
import { MockPaymentGateway } from '../integrations/payments/payment-gateway.js';

/**
 * LOCAL DEVELOPMENT ONLY: `POST /__dev/payments/orders/:orderId/complete` plays the student's
 * part in the mock checkout window. It returns `{ orderId, paymentId, signature }`, exactly what
 * the browser callback would send to `POST /api/v1/payments/verify`.
 *
 * Registered only when APP_ENV=local AND the payment gateway is the mock (see routes/index.ts).
 * Never available in development, staging or production, and never used by the frontend.
 */
export function devPaymentRoutes(api: ApiRouter, deps: AppDependencies): void {
  const gateway = deps.integrations.payments;
  if (!(gateway instanceof MockPaymentGateway)) return;

  api.post(
    '/__dev/payments/orders/:orderId/complete',
    {
      schema: {
        hide: true,
        params: z.object({ orderId: z.string().min(1).max(128) }),
        body: z.strictObject({ outcome: z.enum(['captured', 'failed']).default('captured') }),
        response: {
          200: z.object({ orderId: z.string(), paymentId: z.string(), signature: z.string() }),
        },
      },
    },
    (request) => {
      try {
        return gateway.completeOrder(request.params.orderId, request.body.outcome);
      } catch (error) {
        if (isProviderError(error) && error.kind === 'not_found') throw AppError.notFound('order');
        throw error;
      }
    },
  );
}
