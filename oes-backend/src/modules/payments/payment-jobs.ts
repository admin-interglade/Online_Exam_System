import type { AppDependencies } from '../../app.js';
import type { BackgroundJob } from '../../common/jobs/polling-worker.js';

import { AdminPaymentsService, type CapturedPaymentHandler } from './admin-payments.service.js';
import { PaymentLifecycle } from './payment-lifecycle.js';
import { PaymentReconciliationService } from './payment-reconciliation.service.js';

/**
 * Services and background jobs of Organization Admin payment management, built from the app's
 * dependencies (the controllers and `AppModule.jobs` share these factories).
 */

/**
 * SUCCESS transition for a payment the abandonment job finds captured at the gateway: the same
 * idempotent transition verify and the webhook use (`./payment-lifecycle.ts`).
 */
function capturedHandler(deps: AppDependencies): CapturedPaymentHandler {
  const lifecycle = new PaymentLifecycle({
    db: deps.db,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'payment-lifecycle' }),
    timeZone: deps.config.publicSite.timeZone,
  });
  return async ({ paymentId, gatewayPayment }) => {
    await lifecycle.succeed(paymentId, gatewayPayment, { source: 'SYSTEM' });
  };
}

export function adminPaymentsService(deps: AppDependencies): AdminPaymentsService {
  return new AdminPaymentsService({
    db: deps.db,
    audit: deps.audit,
    gateway: deps.integrations.payments,
    logger: deps.logger.child({ component: 'admin-payments' }),
    timeZone: deps.config.publicSite.timeZone,
    onCaptured: capturedHandler(deps),
  });
}

export function paymentReconciliationService(deps: AppDependencies): PaymentReconciliationService {
  return new PaymentReconciliationService({
    db: deps.db,
    audit: deps.audit,
    gateway: deps.integrations.payments,
    logger: deps.logger.child({ component: 'payment-reconciliation' }),
    timeZone: deps.config.publicSite.timeZone,
  });
}

/** Reconciliation worker and daily scheduler, refund re-check, abandoned payment check. */
export function adminPaymentJobs(deps: AppDependencies): readonly BackgroundJob[] {
  const payments = adminPaymentsService(deps);
  const reconciliation = paymentReconciliationService(deps);
  return [
    reconciliation.schedulerJob(),
    reconciliation.workerJob(),
    payments.refundRecheckJob(),
    payments.abandonmentJob(),
  ];
}
