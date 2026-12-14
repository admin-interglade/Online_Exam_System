import { Link } from 'react-router';
import { CreditCard, PartyPopper } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';

import { REATTEMPT_CONTENT } from '../content/reattempt-content';
import { type RegistrationSummary, registrationTone } from '../reattempt-model';

import styles from '../Reattempt.module.css';

const COPY = REATTEMPT_CONTENT.registration;

export interface RegistrationPanelProps {
  summary: RegistrationSummary;
  /** A payment was reported and the server has not settled it yet. */
  confirming: boolean;
  busy: boolean;
  onPay: (examId: string) => void;
}

/** Where a registration stands: payment due, being confirmed, or confirmed. Server status only. */
export function RegistrationPanel({ summary, confirming, busy, onPay }: RegistrationPanelProps) {
  const { status } = summary;

  let title: string = COPY.pendingTitle;
  let message: string = COPY.pendingMessage;
  if (status === 'REGISTERED') {
    title = COPY.registeredTitle;
    message = COPY.registeredMessage(summary.examName, summary.attemptNumber);
  } else if (status === 'EXAM_COMPLETED') {
    title = COPY.completedTitle;
    message = COPY.completedMessage;
  } else if (status === 'PAYMENT_FAILED') {
    title = COPY.paymentIssueTitle;
    message = COPY.paymentIssueMessage;
  } else if (confirming) {
    title = COPY.confirmingTitle;
    message = COPY.confirmingMessage;
  }
  const payable = (status === 'PENDING_PAYMENT' && !confirming) || status === 'PAYMENT_FAILED';

  return (
    <Card as="section" aria-label={title}>
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <h2 className={styles.heading}>{title}</h2>
          <Badge tone={registrationTone(status)}>{COPY.statusLabels[status]}</Badge>
        </div>
        <Alert
          status={
            status === 'PAYMENT_FAILED' ? 'warning' : status === 'REGISTERED' ? 'success' : 'info'
          }
        >
          {message}
        </Alert>
        <dl className={styles.facts} aria-label={title}>
          <div className={styles.fact}>
            <dt>{COPY.exam}</dt>
            <dd>{summary.examName}</dd>
          </div>
          <div className={styles.fact}>
            <dt>{COPY.attemptNumber}</dt>
            <dd>{summary.attemptNumber}</dd>
          </div>
        </dl>
        <div className={styles.actions}>
          {payable && (
            <Button
              size="lg"
              leadingIcon={<CreditCard aria-hidden="true" />}
              loading={busy}
              onClick={() => {
                onPay(summary.examId);
              }}
            >
              {status === 'PAYMENT_FAILED' ? COPY.retryPayment : COPY.continuePayment}
            </Button>
          )}
          {status === 'REGISTERED' && (
            <Link to={ROUTES.STUDENT_EXAM_EVENTS}>
              <PartyPopper aria-hidden="true" /> {COPY.examsLink}
            </Link>
          )}
          <Link to={ROUTES.STUDENT_EXAM_HISTORY}>{REATTEMPT_CONTENT.history.link}</Link>
        </div>
      </div>
    </Card>
  );
}
