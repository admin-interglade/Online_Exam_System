import { IndianRupee, Receipt, RotateCcw, Wallet } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { StatCard } from '@/components/common/StatCard';
import { useRevenueSummary } from '@/hooks/use-organization-revenue-queries';

import { DashboardWidget } from '../../dashboards/portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod } from '../../dashboards/portal-admin/format';
import { formatMoney, PURPOSE_LABELS } from '../format';
import { UnavailableNote } from './UnavailableNote';
import { type RevenueWidgetProps } from './widget-props';

import dashboard from '../../dashboards/portal-admin/components/dashboard.module.css';

/** Gross revenue, refunds, net revenue and (unrecorded) taxes for the applied filters. */
export function SummaryWidget({ params }: RevenueWidgetProps) {
  const query = useRevenueSummary(params);
  const data = query.data;
  const money = (amount: string) => (data ? formatMoney(amount, data.currency) : amount);

  return (
    <DashboardWidget
      title="Revenue summary"
      icon={Wallet}
      className={dashboard.wide}
      description={data ? `${PURPOSE_LABELS[data.purpose]} in ${data.currency}.` : undefined}
      period={data ? `${formatPeriod(data.period)} (${data.timeZone})` : undefined}
      query={query}
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={dashboard.tiles}>
            <StatCard
              label="Gross revenue"
              value={money(data.gross)}
              hint={`${formatCount(data.collectedCount)} payments collected in the period`}
              icon={<IndianRupee />}
              tone="success"
            />
            <StatCard
              label="Refunds"
              value={money(data.refunds)}
              hint={`${formatCount(data.refundCount)} refunds completed in the period`}
              icon={<RotateCcw />}
              tone="warning"
            />
            <StatCard
              label="Net revenue"
              value={money(data.net)}
              hint="Gross revenue minus refunds"
              icon={<Receipt />}
              tone="primary"
            />
          </div>
          <UnavailableNote label="Taxes collected" info={data.taxes} />
          {data.undatedRefunds.count > 0 && (
            <Alert status="warning" title="Refunds without a refund record">
              {formatCount(data.undatedRefunds.count)} payments show{' '}
              {money(data.undatedRefunds.amount)} refunded with no completed refund transaction, so
              that amount has no refund date and is not in the refunds above.
            </Alert>
          )}
        </div>
      )}
    </DashboardWidget>
  );
}
