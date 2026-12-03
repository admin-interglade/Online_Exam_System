import { GraduationCap, School, UserRoundSearch, Users } from 'lucide-react';

import { BarList } from '@/components/charts/BarList';
import { StatCard } from '@/components/common/StatCard';
import { useDashboardStudents } from '@/hooks/use-admin-dashboard-queries';

import { drillDown } from '../drill-down';
import { formatCount } from '../format';
import { DashboardWidget } from './DashboardWidget';

import styles from './dashboard.module.css';

const students = (value: number) => `${formatCount(value)} ${value === 1 ? 'student' : 'students'}`;

/** Section A: school totals and students by category and school (not date-filtered). */
export function StudentsWidget({ available }: { available: boolean }) {
  const query = useDashboardStudents(available);
  const data = query.data;
  const isEmpty = data !== undefined && data.schools.total === 0 && data.students.total === 0;

  return (
    <DashboardWidget
      title="Schools and students"
      icon={GraduationCap}
      description="All time, not affected by the date filter."
      available={available}
      query={query}
      empty={
        isEmpty
          ? {
              title: 'No schools or students yet',
              description: 'Registered schools and students will be counted here.',
            }
          : null
      }
      className={styles.wide}
    >
      {data && (
        <div className={styles.stack}>
          <div className={styles.tiles}>
            <StatCard
              label="Registered schools"
              value={formatCount(data.schools.total)}
              hint={`${formatCount(data.schools.active)} active`}
              icon={<School />}
              tone="primary"
              to={drillDown('schools', {})}
              linkLabel={`View ${formatCount(data.schools.total)} registered schools`}
            />
            <StatCard
              label="Students"
              value={formatCount(data.students.total)}
              hint={data.students.byAccountStatus
                .map(
                  (entry) =>
                    `${formatCount(entry.count)} ${entry.status.toLowerCase().replaceAll('_', ' ')}`,
                )
                .join(' · ')}
              icon={<Users />}
              tone="primary"
              to={drillDown('students', {})}
              linkLabel={`View ${formatCount(data.students.total)} students`}
            />
            <StatCard
              label="Awaiting category review"
              value={formatCount(data.students.pendingCategoryReview)}
              hint="Age and grade matched no single category"
              icon={<UserRoundSearch />}
              tone="warning"
              highlighted={data.students.pendingCategoryReview > 0}
              to={drillDown('students', { categoryStatus: 'PENDING_REVIEW' })}
              linkLabel="View students awaiting category review"
            />
          </div>
          <div className={styles.columns}>
            <div className={styles.block}>
              <h3 className={styles.blockTitle}>Students by category</h3>
              {data.byCategory.length === 0 ? (
                <p className={styles.muted}>No categories are configured.</p>
              ) : (
                <BarList
                  aria-label="Students by category"
                  describeValue={students}
                  items={data.byCategory.map((category) => ({
                    id: category.categoryId,
                    label: category.name,
                    meta: category.isActive ? undefined : 'inactive',
                    value: category.count,
                    to: drillDown('students', { categoryId: category.categoryId }),
                  }))}
                />
              )}
            </div>
            <div className={styles.block}>
              <h3 className={styles.blockTitle}>Students by school</h3>
              {data.bySchool.items.length === 0 ? (
                <p className={styles.muted}>No schools are registered.</p>
              ) : (
                <BarList
                  aria-label="Students by school, most first"
                  describeValue={students}
                  items={data.bySchool.items.map((school) => ({
                    id: school.schoolId,
                    label: school.name,
                    meta:
                      [school.city, school.isActive ? null : 'inactive']
                        .filter(Boolean)
                        .join(' · ') || undefined,
                    value: school.count,
                    to: drillDown('students', { schoolId: school.schoolId }),
                  }))}
                />
              )}
              <p className={styles.footnote}>
                {data.bySchool.remainingSchools > 0 &&
                  `${formatCount(data.bySchool.remainingSchools)} more schools with ${students(data.bySchool.remainingStudents)}. `}
                {data.students.atUnlistedSchool > 0 &&
                  `${students(data.students.atUnlistedSchool)} at a school not in the list.`}
              </p>
            </div>
          </div>
        </div>
      )}
    </DashboardWidget>
  );
}
