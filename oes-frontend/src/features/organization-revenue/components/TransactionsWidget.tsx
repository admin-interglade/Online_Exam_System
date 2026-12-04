import { ListOrdered } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Pagination } from '@/components/common/Pagination';
import { Select } from '@/components/inputs/Select';
import { useRevenueTransactions } from '@/hooks/use-organization-revenue-queries';
import {
  type PaymentStatus,
  type StatusGroup,
  TRANSACTION_SORTS,
  type TransactionSort,
} from '@/types/organization-revenue';
import { type Tone } from '@/types/ui';
import { formatZonedDateTime } from '@/utils/date-time';

import { DashboardWidget } from '../../dashboards/portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod, humanizeStatus } from '../../dashboards/portal-admin/format';
import { formatMethod, formatMoney, PURPOSE_LABELS } from '../format';
import { type RevenueWidgetProps } from './widget-props';

import dashboard from '../../dashboards/portal-admin/components/dashboard.module.css';
import styles from '../OrganizationRevenue.module.css';

export const TRANSACTION_PAGE_SIZE = 20;

const SORT_LABELS: Record<TransactionSort, string> = {
  '-transactionDate': 'Newest first',
  transactionDate: 'Oldest first',
  '-amount': 'Largest amount',
  amount: 'Smallest amount',
  studentName: 'Student name',
  schoolName: 'School name',
  status: 'Status',
};

const GROUP_TONES: Record<StatusGroup, Tone> = {
  COLLECTED: 'success',
  PENDING: 'warning',
  FAILED: 'error',
};

/**
 * Payments of the period, one row each, with totals for the same filters (so they can be checked
 * against the summary). Opening this table is audited by the backend: it lists students.
 */
export function TransactionsWidget({ options, params, section, setSection }: RevenueWidgetProps) {
  const query = useRevenueTransactions({
    ...params,
    ...(section.txStatus ? { status: section.txStatus } : {}),
    sort: section.txSort,
    page: section.txPage,
    pageSize: TRANSACTION_PAGE_SIZE,
  });
  const data = query.data;

  return (
    <DashboardWidget
      title="Transactions"
      icon={ListOrdered}
      className={dashboard.wide}
      description="Transaction date: paid time for collected payments, otherwise when the payment was created."
      period={data ? formatPeriod(data.period) : undefined}
      query={query}
      actions={
        <div className={styles.inline}>
          <Select
            label="Status"
            hideLabel
            placeholder="All statuses"
            clearable
            options={options.statuses.map((status) => ({
              value: status,
              label: humanizeStatus(status),
            }))}
            value={section.txStatus}
            onChange={(value) => {
              setSection({ txStatus: value as PaymentStatus | null, txPage: 1 });
            }}
          />
          <Select
            label="Sort transactions"
            hideLabel
            options={TRANSACTION_SORTS.map((sort) => ({ value: sort, label: SORT_LABELS[sort] }))}
            value={section.txSort}
            onChange={(value) => {
              if (value) setSection({ txSort: value as TransactionSort, txPage: 1 });
            }}
          />
        </div>
      }
      empty={data?.totals.count === 0 ? { title: 'No payments match these filters' } : null}
    >
      {data && (
        <div className={dashboard.stack}>
          <p className={dashboard.muted}>
            {formatCount(data.totals.count)} payments · collected{' '}
            {formatMoney(data.totals.paidAmount, data.currency)} · refunded{' '}
            {formatMoney(data.totals.refundedAmount, data.currency)} · net{' '}
            {formatMoney(data.totals.netAmount, data.currency)}
          </p>
          <div className={styles.tableScroll}>
            <table className={dashboard.table}>
              <caption className="srOnly">Payment transactions</caption>
              <thead>
                <tr>
                  <th scope="col">Transaction</th>
                  <th scope="col">Student</th>
                  <th scope="col">School</th>
                  <th scope="col">Category</th>
                  <th scope="col">Fee</th>
                  <th scope="col">Method</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Paid</th>
                  <th scope="col">Refunded</th>
                  <th scope="col">Status</th>
                  <th scope="col">Date</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <tr key={row.paymentId}>
                    <th scope="row">
                      <span className={styles.mono}>
                        {row.gatewayTransactionId ?? row.paymentId.slice(0, 8)}
                      </span>
                    </th>
                    <td>{row.student.name}</td>
                    <td>{row.school?.name ?? '—'}</td>
                    <td>{row.category?.name ?? '—'}</td>
                    <td>{PURPOSE_LABELS[row.purpose]}</td>
                    <td>{formatMethod(row.method)}</td>
                    <td>{formatMoney(row.amount, row.currency)}</td>
                    <td>{formatMoney(row.paidAmount, row.currency)}</td>
                    <td>
                      {formatMoney(row.refundedAmount, row.currency)}
                      {row.lastRefundAt && (
                        <span className={dashboard.muted}>
                          {' '}
                          ({formatZonedDateTime(row.lastRefundAt, data.timeZone)})
                        </span>
                      )}
                    </td>
                    <td>
                      <Badge size="sm" tone={GROUP_TONES[row.statusGroup]}>
                        {humanizeStatus(row.status)}
                      </Badge>
                    </td>
                    <td>{formatZonedDateTime(row.transactionDate, data.timeZone)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={data.page.page}
            pageSize={data.page.pageSize}
            totalItems={data.page.totalItems}
            onPageChange={(page) => {
              setSection({ txPage: page });
            }}
            disabled={query.isFetching}
          />
          <p className={dashboard.muted}>
            Tax, discount and settlement date are not recorded for payments.
          </p>
        </div>
      )}
    </DashboardWidget>
  );
}
