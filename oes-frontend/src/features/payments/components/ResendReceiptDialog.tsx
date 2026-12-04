import { type SyntheticEvent, useId, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useResendReceipt } from '@/hooks/use-payment-history';
import { useStudentProfile } from '@/hooks/use-student-profile';
import { normalizeApiError } from '@/services/api/api-error';
import { email as emailValidator, required, runValidators } from '@/utils/validators';

import { resendErrorText } from '../receipt-model';

export interface ResendReceiptDialogProps {
  payment: { paymentId: string; receiptNumber: string | null };
  onClose: () => void;
  /** Called after the backend accepted the request (202). */
  onSent: (email: string) => void;
}

/**
 * Emails the existing receipt again. The address starts as the one on the student's profile;
 * the backend checks ownership, rate-limits and never creates a second invoice.
 */
export function ResendReceiptDialog({ payment, onClose, onSent }: ResendReceiptDialogProps) {
  const profile = useStudentProfile();
  const resend = useResendReceipt();
  const formId = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const value = typed ?? profile.data?.contact.email ?? '';

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (resend.isPending) return;
    const address = value.trim();
    const problem = runValidators(
      [required('Enter the email address to send the receipt to.'), emailValidator()],
      address,
      {},
    );
    setFieldError(problem);
    if (problem) return;
    resend.mutate(
      { paymentId: payment.paymentId, email: address },
      {
        onSuccess: () => {
          onSent(address);
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      preventClose={resend.isPending}
      title="Email receipt"
      description={`Receipt ${payment.receiptNumber ?? `for payment ${payment.paymentId}`}`}
      footer={
        <>
          <Button variant="secondary" disabled={resend.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={resend.isPending}>
            {resend.isPending ? 'Sending…' : 'Send receipt'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <TextInput
          label="Email address"
          type="email"
          autoComplete="email"
          required
          value={value}
          error={fieldError}
          helperText="We will send the existing PDF receipt to this address."
          onChange={(event) => {
            setTyped(event.target.value);
            setFieldError(undefined);
          }}
        />
      </form>
      {resend.isError && (
        <Alert status="error" title="Receipt not sent">
          {resendErrorText(normalizeApiError(resend.error))}
        </Alert>
      )}
    </Modal>
  );
}
