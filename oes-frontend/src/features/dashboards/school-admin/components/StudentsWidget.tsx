import { GraduationCap, UserRoundSearch, Users } from 'lucide-react';

import { BarList } from '@/components/charts/BarList';
import { StatCard } from '@/components/common/StatCard';
import { useSchoolStudents } from '@/hooks/use-school-admin-dashboard-queries';
import { widgetParams } from '@/services/school-admin-dashboard/school-admin-dashboard-service';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import { formatCount, humanizeStatus } from '../../portal-admin/format';
import { useSchoolDrillDown } from '../drill-down';
import { AppliedFilters } from './widget-parts';
import { type SchoolWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';

const students = (value: number) => `${formatCount(value)} ${value === 1 ? 'student' : 'students'}`;

/** Section A: registered students by grade and category (current totals). */
export function StudentsWidget({ available, supported, filters }: SchoolWidgetProps) {
  const query = useSchoolStudents(widgetParams(filters, supported), available);
  const drillDown = useSchoolDrillDown();
  const data = query.data;
  const grade = filters.grade === null ? undefined : String(filters.grade);
  const categoryId = filters.categoryId ?? undefined;

  return (
    <DashboardWidget
      title="Registered students"
      icon={GraduationCap}
      description={
        <>
          Students currently at your school.
          <AppliedFilters supported={supported} />
        </>
      }
      available={available}
      query={query}
      empty={
        data?.total === 0
          ? {
              title: 'No students match',
              description: 'Students who register with your school are counted here.',
            }
          : null
      }
      className={dashboard.wide}
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={dashboard.tiles}>
            <StatCard
              label="Registered students"
              value={formatCount(data.total)}
              hint={data.byAccountStatus
                .map(
                  (entry) =>
                    `${formatCount(entry.count)} ${humanizeStatus(entry.status).toLowerCase()}`,
                )
                .join(' · ')}
              icon={<Users />}
              tone="primary"
              to={drillDown('students', { grade, categoryId })}
              linkLabel={`View ${students(data.total)}`}
            />
            <StatCard
              label="Awaiting category review"
              value={formatCount(data.pendingCategoryReview)}
              hint="Age and grade matched no single category"
              icon={<UserRoundSearch />}
              tone="warning"
              highlighted={data.pendingCategoryReview > 0}
              to={drillDown('students', { grade, categoryStatus: 'PENDING_REVIEW' })}
              linkLabel="View students awaiting category review"
            />
          </div>
          <div className={dashboard.columns}>
            <div className={dashboard.block}>
              <h3 className={dashboard.blockTitle}>By grade</h3>
              <BarList
                aria-label="Students by grade"
                describeValue={students}
                items={data.byGrade.map((row) => ({
                  id: String(row.grade),
                  label: `Grade ${row.grade}`,
                  value: row.count,
                  to: drillDown('students', { grade: String(row.grade), categoryId }),
                }))}
              />
            </div>
            <div className={dashboard.block}>
              <h3 className={dashboard.blockTitle}>By category</h3>
              {data.byCategory.length === 0 ? (
                <p className={dashboard.muted}>No categories are configured.</p>
              ) : (
                <BarList
                  aria-label="Students by category"
                  describeValue={students}
                  items={data.byCategory.map((row) => ({
                    id: row.categoryId,
                    label: row.name,
                    meta: row.isActive ? undefined : 'inactive',
                    value: row.count,
                    to: drillDown('students', { grade, categoryId: row.categoryId }),
                  }))}
                />
              )}
              {data.pendingCategoryReview > 0 && (
                <p className={dashboard.footnote}>
                  {students(data.pendingCategoryReview)} without a category yet.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </DashboardWidget>
  );
}
