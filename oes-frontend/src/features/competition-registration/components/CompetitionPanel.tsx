import { CalendarDays, GraduationCap, Timer, Trophy } from 'lucide-react';

import {
  formatDateRange,
  formatDateTime,
} from '@/features/dashboards/student/student-dashboard-model';
import { formatAmount } from '@/features/payments/payment-model';
import { type RegistrationFee } from '@/types/payments';
import { type DashboardUpcomingExam } from '@/types/student-dashboard';

import styles from '../CompetitionRegistration.module.css';

export interface CompetitionPanelProps {
  exam: DashboardUpcomingExam;
  /** The backend's fee; null while loading or when it could not be read. */
  fee: RegistrationFee | null;
}

/** What the student is registering for: the admin's exam and the fee, as the backend reports. */
export function CompetitionPanel({ exam, fee }: CompetitionPanelProps) {
  const rows = [
    { id: 'event', icon: Trophy, label: 'Event', value: exam.title },
    {
      id: 'window',
      icon: CalendarDays,
      label: 'Exam window',
      value: formatDateRange(exam.startsAt, exam.endsAt, exam.timeZone),
    },
    ...(exam.durationMinutes !== null
      ? [
          {
            id: 'duration',
            icon: Timer,
            label: 'Duration',
            value: `${String(exam.durationMinutes)} minutes`,
          },
        ]
      : []),
    ...(exam.levelName
      ? [
          {
            id: 'level',
            icon: GraduationCap,
            label: 'Level',
            value: exam.levelName,
            highlight: true,
          },
        ]
      : []),
  ];

  return (
    <section className={styles.panel} aria-labelledby="competition-panel-title">
      <p className={styles.panelEyebrow}>Competition</p>
      <p className={styles.panelMeta}>
        Opens: {formatDateTime(exam.startsAt, exam.timeZone)}
        <br />
        Closes: {formatDateTime(exam.endsAt, exam.timeZone)}
      </p>
      <h2 id="competition-panel-title" className={styles.panelTitle}>
        Your Big Maths Challenge Awaits!
      </h2>
      <dl className={styles.panelFacts}>
        {rows.map(({ id, icon: Icon, label, value, highlight }) => (
          <div key={id} className={styles.panelFact}>
            <dt>
              <Icon aria-hidden="true" />
              {label}
            </dt>
            <dd className={highlight ? styles.panelHighlight : undefined}>{value}</dd>
          </div>
        ))}
      </dl>
      <div className={styles.feeBox}>
        <p className={styles.feeLabel}>Registration fee</p>
        <p className={styles.feeValue}>
          {fee ? formatAmount(fee.totalAmount, fee.currency) : 'Shown at checkout'}
        </p>
        {fee?.taxAmount ? (
          <p className={styles.feeNote}>Includes taxes. Coupons can be applied at checkout.</p>
        ) : (
          <p className={styles.feeNote}>Coupons can be applied at checkout.</p>
        )}
      </div>
    </section>
  );
}
