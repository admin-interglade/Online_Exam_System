import { type ReactNode } from 'react';
import { CircleCheck, CircleX, Clock, CreditCard, RotateCcw } from 'lucide-react';

import { StatCard } from '@/components/common/StatCard';
import { useDashboardPayments } from '@/hooks/use-admin-dashboard-queries';
import { type DashboardRange } from '@/services/admin-dashboard/admin-dashboard-service';
import { type PaymentGroup } from '@/types/admin-dashboard';
import { type Tone } from '@/types/ui';

import { drillDown } from '../drill-down';
import { formatAmounts, formatCount, formatPeriod, humanizeStatus } from '../format';
import { DashboardWidget } from './DashboardWidget';

import styles from './dashboard.module.css';

/** Presentation per group. Which statuses belong to a group comes from the backend. */
const GROUPS: Record<PaymentGroup, { label: string; tone: Tone; icon: ReactNode }> = {
  PAID: { label: 'Paid', tone: 'success', icon: <CircleCheck /> },
  PENDING: { label: 'Pending', tone: 'warning', icon: <Clock /> },
  UNSUCCESSFUL: { label: 'Failed or cancelled', tone: 'error', icon: <CircleX /> },
  REFUNDED: { label: 'Refunded', tone: 'neutral', icon: <RotateCcw /> },
};

/** Section C: payments created in the period, paid vs pending, with every backend status. */
export function PaymentsWidget({
  available,
  range,
}: {
  available: boolean;
  range: DashboardRange;
}) {
  const query = useDashboardPayments(range, available);
  const data = query.data;

  return (
    <DashboardWidget
      title="Payments"
      icon={CreditCard}
      period={data ? `Created ${formatPeriod(data.range)} (${data.timeZone})` : undefined}
      available={available}
      query={query}
      empty={
        data?.total === 0
          ? { title: 'No payments in this period', description: 'Try a longer period.' }
          : null
      }
    >
      {data && (
        <div className={styles.stack}>
          <div className={styles.tiles}>
            {data.byGroup.map((group) => {
              const meta = GROUPS[group.group];
              return (
                <StatCard
                  key={group.group}
                  label={meta.label}
                  value={formatCount(group.count)}
                  hint={formatAmounts(group.amounts)}
                  icon={meta.icon}
                  tone={meta.tone}
                  highlighted={group.group === 'PENDING' && group.count > 0}
                  to={drillDown('payments', { ...data.range, group: group.group })}
                  linkLabel={`View ${formatCount(group.count)} ${meta.label.toLowerCase()} payments`}
                />
              );
            })}
          </div>
          <table className={styles.table}>
            <caption className="srOnly">Payments by status</caption>
            <thead>
              <tr>
                <th scope="col">Status</th>
                <th scope="col">Payments</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.byStatus.map((row) => (
                <tr key={row.status}>
                  <th scope="row">
                    {humanizeStatus(row.status)}{' '}
                    <span className={styles.muted}>({GROUPS[row.group].label})</span>
                  </th>
                  <td>{formatCount(row.count)}</td>
                  <td>{formatAmounts(row.amounts)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DashboardWidget>
  );
}
