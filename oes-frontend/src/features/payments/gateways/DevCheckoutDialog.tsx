import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Modal } from '@/components/modals/Modal';
import { normalizeApiError } from '@/services/api/api-error';
import { type PaymentOrder } from '@/types/payments';

import { formatAmount } from '../payment-model';
import { completeDevOrder, type DevCheckoutOutcome } from './dev-checkout-api';
import { type GatewayOutcome } from './gateway-types';

export interface DevCheckoutDialogProps {
  order: PaymentOrder & { orderId: string };
  onDone: (outcome: GatewayOutcome) => void;
}

/**
 * LOCAL DEVELOPMENT ONLY: stands in for the Razorpay window when the backend runs its mock
 * gateway. "Pay" and "Fail" settle the order on the backend's dev route; the result then goes
 * through the normal `/payments/verify` flow, exactly as a Razorpay callback would.
 */
export function DevCheckoutDialog({ order, onDone }: DevCheckoutDialogProps) {
  const [busy, setBusy] = useState<DevCheckoutOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  const settle = async (outcome: DevCheckoutOutcome) => {
    if (busy) return;
    setBusy(outcome);
    setError(null);
    try {
      const result = await completeDevOrder(order.orderId, outcome);
      // Razorpay reports a decline as `payment.failed` and never hands over a result.
      onDone(outcome === 'captured' ? { kind: 'completed', result } : { kind: 'failed' });
    } catch (failure: unknown) {
      setError(normalizeApiError(failure).userMessage);
      setBusy(null);
    }
  };

  const cancel = () => {
    if (!busy) onDone({ kind: 'dismissed' });
  };

  return (
    <Modal
      open
      size="sm"
      onClose={cancel}
      preventClose={busy !== null}
      title="Test payment (local only)"
      description={`Mock gateway order ${order.orderId} for ${formatAmount(order.amount, order.currency)}. No money moves; this window never appears in a production build.`}
      footer={
        <>
          <Button variant="secondary" disabled={busy !== null} onClick={cancel}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={busy === 'failed'}
            disabled={busy === 'captured'}
            onClick={() => void settle('failed')}
          >
            Fail
          </Button>
          <Button
            loading={busy === 'captured'}
            disabled={busy === 'failed'}
            onClick={() => void settle('captured')}
          >
            Pay (simulate success)
          </Button>
        </>
      }
    >
      {error && (
        <Alert status="error" title="The mock gateway did not answer">
          {error} Is the backend running locally with the mock gateway?
        </Alert>
      )}
    </Modal>
  );
}
