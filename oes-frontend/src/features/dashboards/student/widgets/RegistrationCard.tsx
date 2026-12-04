import { Link } from 'react-router';
import { CreditCard } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { type StudentDashboard } from '@/types/student-dashboard';

import {
  formatMoney,
  PAYMENT_LABELS,
  REGISTRATION_LABELS,
  shouldShowPayNow,
} from '../student-dashboard-model';
import { STUDENT_DESTINATIONS } from '../student-destinations';
import { DashboardAction } from './DashboardAction';

import styles from '../StudentDashboard.module.css';

export interface RegistrationCardProps {
  registration: StudentDashboard['registration'];
  payment: StudentDashboard['payment'];
}

/** Registration and registration-fee status, with Pay Now only when the backend allows it. */
export function RegistrationCard({ registration, payment }: RegistrationCardProps) {
  const title = 'Registration and payment';
  if (!registration && !payment) {
    return (
      <Card as="section" aria-label={title} title={title}>
        <EmptyState
          icon={CreditCard}
          title="Status not available"
          description="Please check back later."
        />
      </Card>
    );
  }
  const reg = registration ? REGISTRATION_LABELS[registration.status] : null;
  const pay = payment ? PAYMENT_LABELS[payment.status] : null;
  const historyHref = STUDENT_DESTINATIONS.paymentHistory;

  return (
    <Card
      as="section"
      aria-label={title}
      title={title}
      actions={historyHref ? <Link to={historyHref}>Payment history and receipts</Link> : undefined}
    >
      <dl className={styles.facts}>
        {reg && (
          <div className={styles.fact}>
            <dt>Registration</dt>
            <dd>
              <Badge tone={reg.tone} dot>
                {reg.label}
              </Badge>
            </dd>
          </div>
        )}
        {pay && payment && (
          <div className={styles.fact}>
            <dt>Payment</dt>
            <dd>
              <Badge tone={pay.tone} dot>
                {pay.label}
              </Badge>
            </dd>
          </div>
        )}
        {payment?.amountDue && (
          <div className={styles.fact}>
            <dt>Amount due</dt>
            <dd className={styles.strong}>{formatMoney(payment.amountDue)}</dd>
          </div>
        )}
      </dl>
      <p className={styles.muted}>{pay?.description ?? reg?.description}</p>
      {shouldShowPayNow(payment) && (
        <DashboardAction
          to={STUDENT_DESTINATIONS.payment}
          icon={<CreditCard aria-hidden="true" />}
          unavailableNote="Online payment opens here soon."
        >
          Pay Now
        </DashboardAction>
      )}
    </Card>
  );
}
