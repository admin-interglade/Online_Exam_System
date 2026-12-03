import { ClipboardList, UserPlus } from 'lucide-react';

import { ColumnChart } from '@/components/charts/ColumnChart';
import { Badge } from '@/components/common/Badge';
import { StatCard } from '@/components/common/StatCard';
import { useDashboardRegistrations } from '@/hooks/use-admin-dashboard-queries';
import { type DashboardRange } from '@/services/admin-dashboard/admin-dashboard-service';
import { type PeriodCounts, type ReportingPeriod } from '@/types/admin-dashboard';

import { drillDown } from '../drill-down';
import { formatCount, formatPeriod, formatShortDay, humanizeStatus } from '../format';
import { DashboardWidget } from './DashboardWidget';

import styles from './dashboard.module.css';

interface Periods {
  today: ReportingPeriod;
  currentWeek: ReportingPeriod;
  range: ReportingPeriod;
}

function CountRow({
  title,
  counts,
  periods,
  type,
}: {
  title: string;
  counts: PeriodCounts;
  periods: Periods;
  type: 'student' | 'exam';
}) {
  const link = (period: ReportingPeriod) => drillDown('registrations', { type, ...period });
  const cells = [
    { id: 'today', label: 'Today', value: counts.today, period: periods.today },
    { id: 'week', label: 'This week', value: counts.currentWeek, period: periods.currentWeek },
    { id: 'range', label: 'Selected period', value: counts.inRange, period: periods.range },
  ];
  return (
    <div className={styles.block}>
      <h3 className={styles.blockTitle}>{title}</h3>
      <div className={styles.tiles}>
        {cells.map((cell) => (
          <StatCard
            key={cell.id}
            label={cell.label}
            value={formatCount(cell.value)}
            hint={formatPeriod(cell.period)}
            to={link(cell.period)}
            linkLabel={`View ${title.toLowerCase()}, ${formatPeriod(cell.period)}`}
          />
        ))}
      </div>
    </div>
  );
}

/** Section B: new student accounts and exam enrolments today, this week and in the range. */
export function RegistrationsWidget({
  available,
  range,
}: {
  available: boolean;
  range: DashboardRange;
}) {
  const query = useDashboardRegistrations(range, available);
  const data = query.data;

  return (
    <DashboardWidget
      title="Registrations"
      icon={UserPlus}
      period={data ? `Selected period: ${formatPeriod(data.range)} (${data.timeZone})` : undefined}
      available={available}
      query={query}
      className={styles.wide}
    >
      {data && (
        <div className={styles.stack}>
          <div className={styles.columns}>
            <CountRow
              title="Student registrations"
              counts={data.studentRegistrations}
              periods={data}
              type="student"
            />
            <CountRow
              title="Exam enrolments"
              counts={data.examRegistrations}
              periods={data}
              type="exam"
            />
          </div>
          <div className={styles.columns}>
            <ColumnChart
              title="Student registrations per day"
              valueLabel="Student registrations"
              points={data.daily.map((day) => ({
                key: day.date,
                label: formatShortDay(day.date),
                value: day.studentRegistrations,
              }))}
            />
            <ColumnChart
              title="Exam enrolments per day"
              valueLabel="Exam enrolments"
              points={data.daily.map((day) => ({
                key: day.date,
                label: formatShortDay(day.date),
                value: day.examRegistrations,
              }))}
            />
          </div>
          <div className={styles.inline}>
            <ClipboardList className={styles.inlineIcon} aria-hidden="true" />
            <span className={styles.muted}>Enrolments in the selected period by status:</span>
            {data.examRegistrations.inRangeByStatus.map((entry) => (
              <Badge key={entry.status} size="sm" tone="neutral">
                {humanizeStatus(entry.status)}: {formatCount(entry.count)}
              </Badge>
            ))}
          </div>
        </div>
      )}
    </DashboardWidget>
  );
}
