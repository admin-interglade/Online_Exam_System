import { type ReactNode } from 'react';
import { CircleCheck, CircleX, Clock, CreditCard, RotateCcw } from 'lucide-react';

import { StatCard } from '@/components/common/StatCard';
import { useSchoolPayments } from '@/hooks/use-school-admin-dashboard-queries';
import { widgetParams } from '@/services/school-admin-dashboard/school-admin-dashboard-service';
import { type PaymentGroup } from '@/types/admin-dashboard';
import { type Tone } from '@/types/ui';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import {
  formatAmounts,
  formatCount,
  formatPeriod,
  humanizeStatus,
} from '../../portal-admin/format';
import { useSchoolDrillDown } from '../drill-down';
import { AppliedFilters } from './widget-parts';
import { type SchoolWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';

/** Presentation per group. Which statuses belong to a group comes from the backend. */
const GROUPS: Record<PaymentGroup, { label: string; tone: Tone; icon: ReactNode }> = {
  PAID: { label: 'Paid', tone: 'success', icon: <CircleCheck /> },
  PENDING: { label: 'Pending', tone: 'warning', icon: <Clock /> },
  UNSUCCESSFUL: { label: 'Failed or cancelled', tone: 'error', icon: <CircleX /> },
  REFUNDED: { label: 'Refunded', tone: 'neutral', icon: <RotateCcw /> },
};

/** Section B: the school's payments created in the period, by group and status. */
export function PaymentsWidget({ available, supported, filters }: SchoolWidgetProps) {
  const query = useSchoolPayments(widgetParams(filters, supported), available);
  const drillDown = useSchoolDrillDown();
  const data = query.data;
  const carried = {
    grade: filters.grade === null ? undefined : String(filters.grade),
    categoryId: filters.categoryId ?? undefined,
  };

  return (
    <DashboardWidget
      title="Payment status"
      icon={CreditCard}
      description={<AppliedFilters supported={supported} />}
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
        <div className={dashboard.stack}>
          <div className={dashboard.tiles}>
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
                  to={drillDown('payments', { ...data.range, ...carried, group: group.group })}
                  linkLabel={`View ${formatCount(group.count)} ${meta.label.toLowerCase()} payments`}
                />
              );
            })}
          </div>
          <table className={dashboard.table}>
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
                    <span className={dashboard.muted}>({GROUPS[row.group].label})</span>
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
