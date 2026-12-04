import { Link } from 'react-router';
import { GraduationCap, School, UserCheck, Users } from 'lucide-react';

import { StatCard } from '@/components/common/StatCard';
import { useOrgSummary } from '@/hooks/use-organization-dashboard-queries';
import { orgWidgetParams } from '@/services/organization-dashboard/organization-dashboard-service';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import { formatCount } from '../../portal-admin/format';
import { schoolDashboardPath } from '../use-org-dashboard-filters';
import { AppliedFilters } from './widget-parts';
import { type OrgWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';
import styles from './org-dashboard.module.css';

/** Schools and students (active / inactive), overall and per school. Current figures. */
export function SummaryWidget({ available, supported, filters }: OrgWidgetProps) {
  const query = useOrgSummary(orgWidgetParams(filters, supported), available);
  const data = query.data;

  return (
    <DashboardWidget
      title="Schools and students"
      icon={School}
      description={
        <>
          Current figures. Active students have an active account; pending payment means the
          registration fee is not paid; inactive means suspended or disabled.
          <AppliedFilters supported={supported} />
        </>
      }
      available={available}
      query={query}
      className={dashboard.wide}
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={dashboard.tiles}>
            <StatCard
              label="Schools"
              value={formatCount(data.schools.total)}
              hint={`${formatCount(data.schools.active)} active · ${formatCount(data.schools.inactive)} inactive`}
              icon={<School />}
              tone="primary"
            />
            <StatCard
              label="Registered students"
              value={formatCount(data.students.total)}
              hint={
                data.students.atUnlistedSchool > 0
                  ? `${formatCount(data.students.atUnlistedSchool)} at a school not in the list`
                  : 'All at listed schools'
              }
              icon={<Users />}
              tone="neutral"
            />
            <StatCard
              label="Active students"
              value={formatCount(data.students.active)}
              hint={`${formatCount(data.students.pendingPayment)} pending payment`}
              icon={<UserCheck />}
              tone="success"
            />
            <StatCard
              label="Inactive students"
              value={formatCount(data.students.inactive)}
              hint="Suspended or disabled accounts"
              icon={<GraduationCap />}
              tone="warning"
            />
          </div>
          {data.bySchool.length > 0 && (
            <div className={styles.tableScroll}>
              <table className={dashboard.table}>
                <caption className={dashboard.blockTitle}>Students by school</caption>
                <thead>
                  <tr>
                    <th scope="col">School</th>
                    <th scope="col" className={styles.numeric}>
                      Students
                    </th>
                    <th scope="col" className={styles.numeric}>
                      Active
                    </th>
                    <th scope="col" className={styles.numeric}>
                      Pending payment
                    </th>
                    <th scope="col" className={styles.numeric}>
                      Inactive
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.bySchool.map((school) => (
                    <tr key={school.schoolId}>
                      <th scope="row">
                        <Link to={schoolDashboardPath(school.schoolId, filters)}>
                          {school.name}
                        </Link>
                        <span className={styles.appliedFilters}>
                          {[school.code, school.isActive ? null : 'Inactive school']
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </th>
                      <td className={styles.numeric}>{formatCount(school.total)}</td>
                      <td className={styles.numeric}>{formatCount(school.active)}</td>
                      <td className={styles.numeric}>{formatCount(school.pendingPayment)}</td>
                      <td className={styles.numeric}>{formatCount(school.inactive)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </DashboardWidget>
  );
}
