import { type ReactNode } from 'react';
import { Link } from 'react-router';
import { CircleCheck, CircleX, Clock, CreditCard, Layers, School, Tags } from 'lucide-react';

import { BarList } from '@/components/charts/BarList';
import { StatCard } from '@/components/common/StatCard';
import { Select } from '@/components/inputs/Select';
import {
  useRevenueByCategory,
  useRevenueByPaymentMode,
  useRevenueBySchool,
  useRevenuePaymentStatus,
} from '@/hooks/use-organization-revenue-queries';
import {
  type Breakdown,
  SCHOOL_SORTS,
  type SchoolSort,
  type StatusGroup,
} from '@/types/organization-revenue';
import { type Tone } from '@/types/ui';

import { DashboardWidget } from '../../dashboards/portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod, humanizeStatus } from '../../dashboards/portal-admin/format';
import { formatMethod, formatMoney } from '../format';
import { schoolDrillDownPath } from '../paths';
import { UnavailableNote } from './UnavailableNote';
import { type RevenueWidgetProps } from './widget-props';

import dashboard from '../../dashboards/portal-admin/components/dashboard.module.css';
import styles from '../OrganizationRevenue.module.css';

const SCHOOL_SORT_LABELS: Record<SchoolSort, string> = {
  '-gross': 'Highest gross revenue',
  '-net': 'Highest net revenue',
  '-refunds': 'Highest refunds',
  '-collectedCount': 'Most payments',
  '-pendingAmount': 'Highest pending amount',
  name: 'School name',
};

/** Header cells and row cells shared by the school, category and method tables. */
function BreakdownHead({ first }: { first: string }) {
  return (
    <thead>
      <tr>
        <th scope="col">{first}</th>
        <th scope="col">Payments</th>
        <th scope="col">Gross</th>
        <th scope="col">Refunds</th>
        <th scope="col">Net</th>
        <th scope="col">Pending</th>
      </tr>
    </thead>
  );
}

function BreakdownCells({ row, currency }: { row: Breakdown; currency: string }) {
  return (
    <>
      <td>{formatCount(row.collectedCount)}</td>
      <td>{formatMoney(row.gross, currency)}</td>
      <td>{formatMoney(row.refunds, currency)}</td>
      <td>{formatMoney(row.net, currency)}</td>
      <td>
        {formatMoney(row.pendingAmount, currency)}{' '}
        <span className={dashboard.muted}>({formatCount(row.pendingCount)})</span>
      </td>
    </>
  );
}

function Table({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className={styles.tableScroll}>
      <table className={dashboard.table}>
        <caption className="srOnly">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

/** Revenue per school, sortable; each school links to its dashboard with the same period. */
export function BySchoolWidget({ params, section, setSection }: RevenueWidgetProps) {
  const query = useRevenueBySchool({ ...params, sort: section.schoolSort });
  const data = query.data;
  return (
    <DashboardWidget
      title="Revenue by school"
      icon={School}
      className={dashboard.wide}
      period={data ? formatPeriod(data.period) : undefined}
      query={query}
      actions={
        <Select
          label="Sort schools by"
          hideLabel
          options={SCHOOL_SORTS.map((sort) => ({ value: sort, label: SCHOOL_SORT_LABELS[sort] }))}
          value={section.schoolSort}
          onChange={(value) => {
            if (value) setSection({ schoolSort: value as SchoolSort });
          }}
        />
      }
      empty={data?.items.length === 0 ? { title: 'No schools yet' } : null}
    >
      {data && (
        <Table caption="Revenue by school">
          <BreakdownHead first="School" />
          <tbody>
            {data.items.map((row) => (
              <tr key={row.school?.id ?? 'none'}>
                <th scope="row">
                  {row.school ? (
                    <Link to={schoolDrillDownPath(row.school.id, data.period)}>
                      {row.school.name}
                    </Link>
                  ) : (
                    'No school selected'
                  )}
                  {row.school && !row.school.isActive && (
                    <span className={dashboard.muted}> (inactive)</span>
                  )}
                </th>
                <BreakdownCells row={row} currency={data.currency} />
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </DashboardWidget>
  );
}

/** Revenue per student category (the student's current category). */
export function ByCategoryWidget({ params }: RevenueWidgetProps) {
  const query = useRevenueByCategory(params);
  const data = query.data;
  return (
    <DashboardWidget
      title="Revenue by category"
      icon={Tags}
      description="By each student's current category."
      period={data ? formatPeriod(data.period) : undefined}
      query={query}
      empty={data?.items.length === 0 ? { title: 'No categories yet' } : null}
    >
      {data && (
        <div className={dashboard.stack}>
          <BarList
            aria-label="Gross revenue by category"
            items={data.items.map((row) => ({
              id: row.category?.id ?? 'none',
              label: row.category?.name ?? 'No category yet',
              value: Number(row.gross),
            }))}
            formatValue={(value) => formatMoney(value.toFixed(2), data.currency)}
          />
          <Table caption="Revenue by category">
            <BreakdownHead first="Category" />
            <tbody>
              {data.items.map((row) => (
                <tr key={row.category?.id ?? 'none'}>
                  <th scope="row">{row.category?.name ?? 'No category yet'}</th>
                  <BreakdownCells row={row} currency={data.currency} />
                </tr>
              ))}
            </tbody>
          </Table>
          <UnavailableNote label="Discounts" info={data.discounts} />
        </div>
      )}
    </DashboardWidget>
  );
}

/** Online/offline, individual/school-sponsored and the gateway method of each payment. */
export function PaymentModeWidget({ params }: RevenueWidgetProps) {
  const query = useRevenueByPaymentMode(params);
  const data = query.data;
  return (
    <DashboardWidget
      title="Payment mode and payer"
      icon={CreditCard}
      period={data ? formatPeriod(data.period) : undefined}
      query={query}
    >
      {data && (
        <div className={dashboard.stack}>
          <dl className={styles.pairs}>
            <div>
              <dt>Online (gateway)</dt>
              <dd>
                {formatMoney(data.modes.ONLINE.gross, data.currency)} ·{' '}
                {formatCount(data.modes.ONLINE.collectedCount)} payments
              </dd>
            </div>
            <div>
              <dt>Paid by students</dt>
              <dd>
                {formatMoney(data.payerTypes.INDIVIDUAL.gross, data.currency)} ·{' '}
                {formatCount(data.payerTypes.INDIVIDUAL.collectedCount)} payments
              </dd>
            </div>
          </dl>
          <UnavailableNote label="Offline payments" info={data.modes.OFFLINE} />
          <UnavailableNote
            label="School-sponsored payments"
            info={data.payerTypes.SCHOOL_SPONSORED}
          />
          {data.methods.length > 0 && (
            <Table caption="Revenue by payment method">
              <thead>
                <tr>
                  <th scope="col">Method</th>
                  <th scope="col">Attempts</th>
                  <th scope="col">Collected</th>
                  <th scope="col">Pending</th>
                  <th scope="col">Failed</th>
                  <th scope="col">Refunds</th>
                </tr>
              </thead>
              <tbody>
                {data.methods.map((row) => (
                  <tr key={row.method}>
                    <th scope="row">{formatMethod(row.method)}</th>
                    <td>{formatCount(row.paymentCount)}</td>
                    <td>{formatMoney(row.gross, data.currency)}</td>
                    <td>{formatMoney(row.pendingAmount, data.currency)}</td>
                    <td>{formatMoney(row.failedAmount, data.currency)}</td>
                    <td>{formatMoney(row.refunds, data.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      )}
    </DashboardWidget>
  );
}

const GROUPS: Record<StatusGroup, { label: string; tone: Tone; icon: ReactNode }> = {
  COLLECTED: { label: 'Collected', tone: 'success', icon: <CircleCheck /> },
  PENDING: { label: 'Pending', tone: 'warning', icon: <Clock /> },
  FAILED: { label: 'Failed or cancelled', tone: 'error', icon: <CircleX /> },
};

/** Counts and amounts per payment status; pending and failed are never part of revenue. */
export function PaymentStatusWidget({ params }: RevenueWidgetProps) {
  const query = useRevenuePaymentStatus(params);
  const data = query.data;
  return (
    <DashboardWidget
      title="Payment status"
      icon={Layers}
      description="Pending and failed amounts are not revenue."
      period={data ? formatPeriod(data.period) : undefined}
      query={query}
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={dashboard.tiles}>
            {data.groups.map((group) => (
              <StatCard
                key={group.group}
                label={GROUPS[group.group].label}
                value={formatMoney(group.amount, data.currency)}
                hint={`${formatCount(group.count)} payments`}
                icon={GROUPS[group.group].icon}
                tone={GROUPS[group.group].tone}
              />
            ))}
          </div>
          <Table caption="Payments by status">
            <thead>
              <tr>
                <th scope="col">Status</th>
                <th scope="col">Payments</th>
                <th scope="col">Amount</th>
                <th scope="col">Refunded</th>
              </tr>
            </thead>
            <tbody>
              {data.statuses.map((row) => (
                <tr key={row.status}>
                  <th scope="row">
                    {humanizeStatus(row.status)}{' '}
                    <span className={dashboard.muted}>({GROUPS[row.group].label})</span>
                  </th>
                  <td>{formatCount(row.count)}</td>
                  <td>{formatMoney(row.amount, data.currency)}</td>
                  <td>{formatMoney(row.refundedAmount, data.currency)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <UnavailableNote label="Reversed payments" info={data.reversals} />
        </div>
      )}
    </DashboardWidget>
  );
}
