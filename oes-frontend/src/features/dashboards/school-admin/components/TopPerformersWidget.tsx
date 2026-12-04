import { Trophy } from 'lucide-react';

import {
  SCHOOL_DASHBOARD_TOP_LIMIT,
  useSchoolTopPerformers,
} from '@/hooks/use-school-admin-dashboard-queries';
import { widgetParams } from '@/services/school-admin-dashboard/school-admin-dashboard-service';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod } from '../../portal-admin/format';
import { formatRate } from '../format-rate';
import { AppliedFilters } from './widget-parts';
import { type SchoolWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';
import styles from './school-dashboard.module.css';

/** Section E: the school's best students (each student's best published result). */
export function TopPerformersWidget({ available, supported, filters }: SchoolWidgetProps) {
  const params = widgetParams(filters, supported, { limit: SCHOOL_DASHBOARD_TOP_LIMIT });
  const query = useSchoolTopPerformers(params, available);
  const data = query.data;

  return (
    <DashboardWidget
      title="Top performers"
      icon={Trophy}
      description={
        <>
          Each student’s best published result, ranked by percentage. Choose an exam to compare like
          with like.
          <AppliedFilters supported={supported} />
        </>
      }
      period={data ? `Exams started ${formatPeriod(data.range)}` : undefined}
      available={available}
      query={query}
      empty={
        data?.totalStudents === 0
          ? {
              title: 'No published results',
              description: 'Results appear here once they are published.',
            }
          : null
      }
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={styles.tableScroll}>
            <table className={dashboard.table}>
              <caption className="srOnly">Top performers of your school</caption>
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Student</th>
                  <th scope="col">Exam</th>
                  <th scope="col" className={styles.numeric}>
                    Score
                  </th>
                  <th scope="col" className={styles.numeric}>
                    <abbr title="Rank among all participants of that exam">Exam rank</abbr>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <tr key={row.studentId}>
                    <td className={styles.rank}>{row.schoolRank}</td>
                    <th scope="row">
                      {row.studentName}
                      <span className={styles.appliedFilters}>
                        Grade {row.grade}
                        {row.categoryName && ` · ${row.categoryName}`}
                      </span>
                    </th>
                    <td>
                      {row.examTitle}
                      <span className={styles.appliedFilters}>{row.levelName}</span>
                    </td>
                    <td className={styles.numeric}>
                      {formatRate(row.percentage)}
                      <span className={styles.appliedFilters}>
                        {row.marksObtained} / {row.totalMarks}
                      </span>
                    </td>
                    <td className={styles.numeric}>{row.examRank ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.totalStudents > data.items.length && (
            <p className={dashboard.footnote}>
              Top {formatCount(data.items.length)} of {formatCount(data.totalStudents)} students
              with published results. Equal scores share a rank.
            </p>
          )}
        </div>
      )}
    </DashboardWidget>
  );
}
