import { Link } from 'react-router';
import { ChartNoAxesColumn, CircleCheck, ClipboardList, UserCheck } from 'lucide-react';

import { StatCard } from '@/components/common/StatCard';
import { useSchoolPerformance } from '@/hooks/use-school-admin-dashboard-queries';
import { widgetParams } from '@/services/school-admin-dashboard/school-admin-dashboard-service';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import { formatCount, formatInstant, formatPeriod } from '../../portal-admin/format';
import { useSchoolDrillDown } from '../drill-down';
import { formatRate } from '../format-rate';
import { AppliedFilters, Rate } from './widget-parts';
import { type SchoolWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';
import styles from './school-dashboard.module.css';

/** Section D: attendance and pass rates per exam and per exam level. */
export function PerformanceWidget({ available, supported, filters, timeZone }: SchoolWidgetProps) {
  const query = useSchoolPerformance(widgetParams(filters, supported), available);
  const drillDown = useSchoolDrillDown();
  const data = query.data;
  const grade = filters.grade === null ? undefined : String(filters.grade);

  return (
    <DashboardWidget
      title="Attendance and pass rates"
      icon={ChartNoAxesColumn}
      description={
        <>
          Attendance = registered students who started the exam. Pass rate = students with a
          published pass among those with a published result.
          <AppliedFilters supported={supported} />
        </>
      }
      period={data ? `Exams started ${formatPeriod(data.range)} (${data.timeZone})` : undefined}
      available={available}
      query={query}
      empty={
        data?.totals.exams === 0
          ? {
              title: 'No exams in this period',
              description: 'Exams your students were registered for will be measured here.',
            }
          : null
      }
      className={dashboard.wide}
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={dashboard.tiles}>
            <StatCard
              label="Attendance rate"
              value={formatRate(data.totals.attendanceRate)}
              hint={`${formatCount(data.totals.attended)} of ${formatCount(data.totals.registered)} registered`}
              icon={<UserCheck />}
              tone="primary"
            />
            <StatCard
              label="Pass rate"
              value={formatRate(data.totals.passRate)}
              hint={`${formatCount(data.totals.passed)} of ${formatCount(data.totals.resultsPublished)} with published results`}
              icon={<CircleCheck />}
              tone="success"
            />
            <StatCard
              label="Exams"
              value={formatCount(data.totals.exams)}
              hint="Started in the period"
              icon={<ClipboardList />}
              tone="neutral"
            />
          </div>

          <div className={styles.tableScroll}>
            <table className={dashboard.table}>
              <caption className={dashboard.blockTitle}>By exam level</caption>
              <thead>
                <tr>
                  <th scope="col">Level</th>
                  <th scope="col" className={styles.numeric}>
                    Exams
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Registered
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Attendance
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Pass rate
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.byLevel.map((level) => (
                  <tr key={level.examLevelId}>
                    <th scope="row">{level.levelName}</th>
                    <td className={styles.numeric}>{formatCount(level.exams)}</td>
                    <td className={styles.numeric}>{formatCount(level.registered)}</td>
                    <td>
                      <Rate value={level.attendanceRate} />
                    </td>
                    <td>
                      <Rate value={level.passRate} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className={styles.tableScroll}>
            <table className={dashboard.table}>
              <caption className={dashboard.blockTitle}>By exam</caption>
              <thead>
                <tr>
                  <th scope="col">Exam</th>
                  <th scope="col">Level</th>
                  <th scope="col" className={styles.numeric}>
                    Attended
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Attendance
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Passed
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Pass rate
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.byExam.map((exam) => {
                  const target = drillDown('examResults', { id: exam.examId, grade });
                  return (
                    <tr key={exam.examId}>
                      <th scope="row">
                        {target ? <Link to={target}>{exam.title}</Link> : exam.title}
                        <span className={styles.appliedFilters}>
                          {exam.code} · {formatInstant(exam.startsAt, timeZone)}
                        </span>
                      </th>
                      <td>{exam.levelName}</td>
                      <td className={styles.numeric}>
                        {formatCount(exam.attended)} / {formatCount(exam.registered)}
                      </td>
                      <td>
                        <Rate value={exam.attendanceRate} />
                      </td>
                      <td className={styles.numeric}>
                        {formatCount(exam.passed)} / {formatCount(exam.resultsPublished)}
                      </td>
                      <td>
                        <Rate value={exam.passRate} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className={dashboard.footnote}>
            “—” means there is nothing to measure yet (no registrations, or no published results).
          </p>
        </div>
      )}
    </DashboardWidget>
  );
}
