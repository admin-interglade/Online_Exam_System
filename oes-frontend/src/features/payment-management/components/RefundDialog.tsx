import { type SyntheticEvent, useId, useRef, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useRequestRefund } from '@/hooks/use-admin-payments';
import { normalizeApiError } from '@/services/api/api-error';
import { type AdminPaymentDetails, type RefundRequestResult } from '@/types/admin-payments';

import {
  formatMoney,
  REFUND_REASON_MAX,
  REFUND_STATUS_TEXT,
  refundErrorText,
  type RefundFormErrors,
  validateRefund,
} from '../payment-management-model';
import { StatusBadge } from './StatusBadge';

import styles from '../PaymentManagement.module.css';

type Step = 'form' | 'confirm' | 'done';

/**
 * Initiate a refund: amounts from the backend, amount + reason, an explicit confirmation, then
 * the backend's refund id and status. The idempotency key stays the same while the amount and
 * reason are unchanged, so trying again after an unclear outcome never creates a second refund.
 */
export function RefundDialog({
  payment,
  onClose,
}: {
  payment: AdminPaymentDetails;
  onClose: () => void;
}) {
  const refund = useRequestRefund(payment.paymentId);
  const formId = useId();
  const [step, setStep] = useState<Step>('form');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<RefundFormErrors>({});
  const [failure, setFailure] = useState<{ text: string; uncertain: boolean } | null>(null);
  const [result, setResult] = useState<RefundRequestResult | null>(null);
  const request = useRef<{ key: string; amount: string; reason: string } | null>(null);
  const money = (value: number | null) => formatMoney(value, payment.currency);

  const review = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = validateRefund({ amount, reason }, payment.refundableBalance);
    setErrors(found);
    if (Object.keys(found).length === 0) setStep('confirm');
  };

  const submit = () => {
    if (refund.isPending) return;
    const trimmed = { amount: amount.trim(), reason: reason.trim() };
    const current = request.current;
    if (!current || current.amount !== trimmed.amount || current.reason !== trimmed.reason) {
      request.current = {
        key: `refund-${payment.paymentId}-${crypto.randomUUID()}`,
        ...trimmed,
      };
    }
    setFailure(null);
    refund.mutate(
      {
        amount: Number(trimmed.amount),
        reason: trimmed.reason,
        idempotencyKey: request.current?.key ?? '',
      },
      {
        onSuccess: (answer) => {
          setResult(answer);
          setStep('done');
        },
        onError: (error) => {
          setFailure(refundErrorText(normalizeApiError(error)));
          setStep('form');
        },
      },
    );
  };

  const footer =
    step === 'form' ? (
      <>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" form={formId}>
          Review refund
        </Button>
      </>
    ) : step === 'confirm' ? (
      <>
        <Button
          variant="secondary"
          disabled={refund.isPending}
          onClick={() => {
            setStep('form');
          }}
        >
          Back
        </Button>
        <Button variant="danger" loading={refund.isPending} onClick={submit}>
          Confirm refund of {money(Number(amount.trim()))}
        </Button>
      </>
    ) : (
      <Button onClick={onClose}>Done</Button>
    );

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={refund.isPending}
      title={step === 'done' ? 'Refund submitted' : 'Initiate refund'}
      description={`Payment ${payment.paymentId}${payment.studentName ? ` · ${payment.studentName}` : ''}`}
      footer={footer}
    >
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>Payment amount</dt>
          <dd>{money(payment.capturedAmount ?? payment.amount)}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Already refunded</dt>
          <dd>{money(payment.refundedAmount)}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Refundable balance</dt>
          <dd className={styles.strong}>{money(payment.refundableBalance)}</dd>
        </div>
      </dl>

      {failure && (
        <Alert
          status={failure.uncertain ? 'warning' : 'error'}
          title={failure.uncertain ? 'Refund outcome not confirmed' : 'Refund not requested'}
        >
          {failure.text}
        </Alert>
      )}

      {step === 'form' && (
        <form id={formId} className={styles.form} onSubmit={review} noValidate>
          <TextInput
            label={`Refund amount (${payment.currency})`}
            required
            inputMode="decimal"
            value={amount}
            error={errors.amount}
            helperText={
              payment.refundableBalance === null
                ? 'The refundable balance is not available; the system checks the amount.'
                : `Up to ${money(payment.refundableBalance)}.`
            }
            onChange={(event) => {
              setAmount(event.target.value);
              setErrors((current) => ({ ...current, amount: undefined }));
            }}
          />
          <Textarea
            label="Reason"
            required
            rows={3}
            maxLength={REFUND_REASON_MAX}
            showCounter
            value={reason}
            error={errors.reason}
            helperText="Recorded in the audit log with your name."
            onChange={(event) => {
              setReason(event.target.value);
              setErrors((current) => ({ ...current, reason: undefined }));
            }}
          />
        </form>
      )}

      {step === 'confirm' && (
        <Alert status="warning" title="Confirm this refund">
          Refund {money(Number(amount.trim()))} to the original payment method for the reason
          &ldquo;{reason.trim()}&rdquo;. This is sent to the payment gateway and cannot be undone
          here.
        </Alert>
      )}

      {step === 'done' && result && (
        <div className={styles.result} aria-live="polite">
          <dl className={styles.facts}>
            <div className={styles.fact}>
              <dt>Refund request ID</dt>
              <dd>{result.refundId}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Amount</dt>
              <dd>{money(result.amount ?? Number(amount.trim()))}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Status</dt>
              <dd>
                <StatusBadge value={result.status} table={REFUND_STATUS_TEXT} />
              </dd>
            </div>
          </dl>
          {result.status.known !== 'SUCCESS' && (
            <p className={styles.note}>
              The refund is complete only when the payment gateway confirms it. Its status on this
              payment updates automatically.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
