import { Percent, Scale } from 'lucide-react';

import {
  useRevenueDiscounts,
  useRevenueReconciliation,
} from '@/hooks/use-organization-revenue-queries';

import { DashboardWidget } from '../../dashboards/portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod } from '../../dashboards/portal-admin/format';
import { formatMoney } from '../format';
import { UnavailableNote } from './UnavailableNote';
import { type RevenueWidgetProps } from './widget-props';

import styles from '../OrganizationRevenue.module.css';

/** Discounts and coupons: not recorded by payments, so nothing is counted. */
export function DiscountsWidget({ params }: RevenueWidgetProps) {
  const query = useRevenueDiscounts(params);
  const data = query.data;
  return (
    <DashboardWidget title="Discounts and coupons" icon={Percent} query={query}>
      {data && (
        <div className={styles.notes}>
          <UnavailableNote label="Discounts" info={data.discounts} />
          <UnavailableNote label="Coupon usage" info={data.coupons} />
        </div>
      )}
    </DashboardWidget>
  );
}

/**
 * Gateway reconciliation. No settlement reports are imported, so only the internal side is
 * shown, labelled as such. Read-only: nothing here changes a financial record.
 */
export function ReconciliationWidget({ params }: RevenueWidgetProps) {
  const query = useRevenueReconciliation(params);
  const data = query.data;
  return (
    <DashboardWidget
      title="Gateway reconciliation"
      icon={Scale}
      period={data ? formatPeriod(data.period) : undefined}
      query={query}
    >
      {data && (
        <div className={styles.notes}>
          <UnavailableNote label="Reconciliation" info={data.reconciliation} />
          <dl className={styles.pairs}>
            <div>
              <dt>Internal successful payments</dt>
              <dd>
                {formatCount(data.internal.successfulCount)} ·{' '}
                {formatMoney(data.internal.collectedAmount, data.currency)}
              </dd>
            </div>
            <div>
              <dt>Internal refunds</dt>
              <dd>
                {formatCount(data.internal.refundCount)} ·{' '}
                {formatMoney(data.internal.refundAmount, data.currency)}
              </dd>
            </div>
            <div>
              <dt>Gateway settlements</dt>
              <dd>Not imported</dd>
            </div>
          </dl>
        </div>
      )}
    </DashboardWidget>
  );
}
