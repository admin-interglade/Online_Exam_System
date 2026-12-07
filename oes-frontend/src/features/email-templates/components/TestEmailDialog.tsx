import { useState } from 'react';
import { AtSign, Send } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useSendTestEmail } from '@/hooks/use-email-queries';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type EmailTemplateSummary, type TestEmailResult } from '@/types/email';
import { email as emailRule, required } from '@/utils/validators';

import { formatDateTime, TEST_EMAIL_TEXT } from '../template-labels';

import styles from '../EmailTemplates.module.css';

export type TestEmailTarget = Pick<EmailTemplateSummary, 'id' | 'templateName' | 'version'>;

function recipientError(value: string): string | undefined {
  return (
    required('Enter the recipient email address.')(value, {}) ??
    emailRule()(value.trim(), {}) ??
    (value.trim().length > 254 ? 'Must be 254 characters or fewer.' : undefined)
  );
}

function failure(error: unknown): { message: string; field: boolean } {
  const apiError = normalizeApiError(error);
  switch (apiError.kind) {
    case 'validation':
      return {
        message:
          apiError.fieldErrors.find((detail) => detail.field.endsWith('recipientEmail'))?.issue ??
          'The server did not accept this recipient address.',
        field: true,
      };
    case 'rateLimited':
      return {
        message:
          'Too many test emails were sent in a short time. Wait a few minutes and try again.',
        field: false,
      };
    case 'server':
      return {
        message: 'The email provider did not accept the test email. Nothing was sent; try again.',
        field: false,
      };
    case 'forbidden':
      return { message: 'You do not have permission to send test emails.', field: false };
    case 'notFound':
      return { message: 'This template or version no longer exists.', field: false };
    default:
      return { message: apiError.userMessage, field: false };
  }
}

/** Opened with a template; unmounting on close resets the steps for the next send. */
export function TestEmailDialog({
  target,
  onClose,
}: {
  target: TestEmailTarget | null;
  onClose: () => void;
}) {
  if (!target) return null;
  return <TestEmailSteps key={target.id} target={target} onClose={onClose} />;
}

type Step =
  | { name: 'recipient' }
  /** One request id per confirmation, so a repeated click or retry sends one email. */
  | { name: 'confirm'; requestId: string }
  | { name: 'sent'; result: TestEmailResult };

function TestEmailSteps({ target, onClose }: { target: TestEmailTarget; onClose: () => void }) {
  const notify = useNotify();
  const send = useSendTestEmail(target.id);
  const [recipient, setRecipient] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [sendError, setSendError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ name: 'recipient' });
  const address = recipient.trim();

  const review = () => {
    const error = recipientError(recipient);
    setFieldError(error);
    setSendError(null);
    if (!error) setStep({ name: 'confirm', requestId: crypto.randomUUID() });
  };

  const confirm = async () => {
    if (step.name !== 'confirm' || send.isPending) return;
    setSendError(null);
    try {
      const result = await send.mutateAsync({
        recipientEmail: address,
        requestId: step.requestId,
        version: target.version,
      });
      setStep({ name: 'sent', result });
      notify.success(`A test email was sent to ${result.recipientEmail}.`, {
        title: 'Test email sent',
      });
    } catch (error: unknown) {
      const { message, field } = failure(error);
      if (field) {
        setFieldError(message);
        setStep({ name: 'recipient' });
      } else {
        setSendError(message);
      }
      notify.error(message, { title: 'Test email not sent' });
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      preventClose={send.isPending}
      title={`Send a test of ${target.templateName}`}
      description={`Version ${String(target.version)}, rendered with sample data.`}
      footer={
        step.name === 'recipient' ? (
          <>
            <Button variant="tertiary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={review}>Review and confirm</Button>
          </>
        ) : step.name === 'confirm' ? (
          <>
            <Button
              variant="tertiary"
              disabled={send.isPending}
              onClick={() => {
                setSendError(null);
                setStep({ name: 'recipient' });
              }}
            >
              Change recipient
            </Button>
            <Button
              loading={send.isPending}
              leadingIcon={<Send aria-hidden="true" />}
              onClick={() => void confirm()}
            >
              {send.isPending ? 'Sending…' : sendError ? 'Try again' : 'Send test email'}
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Done</Button>
        )
      }
    >
      <div className={styles.column}>
        <Alert status="warning" title="Test only">
          {TEST_EMAIL_TEXT}
        </Alert>
        {step.name === 'recipient' && (
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              review();
            }}
          >
            <TextInput
              label="Recipient email address"
              type="email"
              required
              maxLength={254}
              autoComplete="off"
              prefix={<AtSign aria-hidden="true" />}
              helperText="One address. Use an inbox you can check."
              value={recipient}
              error={fieldError}
              onChange={(event) => {
                setRecipient(event.target.value);
                if (fieldError) setFieldError(undefined);
              }}
            />
          </form>
        )}
        {step.name === 'confirm' && (
          <>
            <p>
              Send version {String(target.version)} of <strong>{target.templateName}</strong> as a
              test to <strong>{address}</strong>?
            </p>
            {sendError && (
              <Alert status="error" title="Test email not sent">
                {sendError}
              </Alert>
            )}
          </>
        )}
        {step.name === 'sent' && (
          <Alert status="success" title="Test email sent">
            {step.result.replayed
              ? `This test was already sent to ${step.result.recipientEmail}; it was not sent twice.`
              : `Sent to ${step.result.recipientEmail} at ${formatDateTime(step.result.sentAt)}.`}{' '}
            Subject: {step.result.subject}
          </Alert>
        )}
      </div>
    </Modal>
  );
}
