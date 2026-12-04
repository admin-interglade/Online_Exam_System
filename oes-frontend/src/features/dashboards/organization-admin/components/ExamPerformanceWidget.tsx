import { Link } from 'react-router';
import { ChartNoAxesColumn, CircleCheck, ClipboardList, UserCheck } from 'lucide-react';

import { StatCard } from '@/components/common/StatCard';
import { useOrgExamPerformance } from '@/hooks/use-organization-dashboard-queries';
import { orgWidgetParams } from '@/services/organization-dashboard/organization-dashboard-service';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod } from '../../portal-admin/format';
import { formatRate } from '../../school-admin/format-rate';
import { schoolDashboardPath } from '../use-org-dashboard-filters';
import { ParticipationTable } from './ParticipationTable';
import { AppliedFilters } from './widget-parts';
import { type OrgWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';

/** Participation and pass rates by exam level, exam and school, for exams in the period. */
export function ExamPerformanceWidget({ available, supported, filters }: OrgWidgetProps) {
  const query = useOrgExamPerformance(orgWidgetParams(filters, supported), available);
  const data = query.data;

  return (
    <DashboardWidget
      title="Exam performance"
      icon={ChartNoAxesColumn}
      description={
        <>
          Exams starting in the period. Participation is appeared out of confirmed registrations;
          pass rate is passed out of published results. Provisional and withheld results are not
          counted until published.
          <AppliedFilters supported={supported} />
        </>
      }
      period={data ? `Exams starting ${formatPeriod(data.range)} (${data.timeZone})` : undefined}
      available={available}
      query={query}
      empty={
        data && data.totals.exams === 0
          ? {
              title: 'No exams in this period',
              description: 'Choose another period or clear the exam filters.',
            }
          : null
      }
      className={dashboard.wide}
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={dashboard.tiles}>
            <StatCard
              label="Registered"
              value={formatCount(data.totals.registered)}
              hint={`${formatCount(data.totals.exams)} exams`}
              icon={<ClipboardList />}
              tone="neutral"
            />
            <StatCard
              label="Participation"
              value={formatRate(data.totals.participationRate)}
              hint={`${formatCount(data.totals.appeared)} of ${formatCount(data.totals.registered)} appeared`}
              icon={<UserCheck />}
              tone="primary"
            />
            <StatCard
              label="Pass rate"
              value={formatRate(data.totals.passRate)}
              hint={`${formatCount(data.totals.passed)} of ${formatCount(data.totals.resultsPublished)} published results`}
              icon={<CircleCheck />}
              tone="success"
            />
            <StatCard
              label="Results pending"
              value={formatCount(data.totals.resultsPending)}
              hint="Appeared, result not published yet"
              icon={<ClipboardList />}
              tone="warning"
            />
          </div>
          <ParticipationTable
            caption="By exam level"
            rowHeader="Level"
            rows={data.byLevel.map((level) => ({
              ...level,
              key: level.examLevelId,
              label: `${level.levelName} (${formatCount(level.exams)} exams)`,
            }))}
          />
          <ParticipationTable
            caption="By exam"
            rowHeader="Exam"
            rows={data.byExam.map((exam) => ({
              ...exam,
              key: exam.examId,
              label: `${exam.title} (${exam.code}) · ${exam.levelName}`,
            }))}
          />
          {data.bySchool.length > 0 && (
            <ParticipationTable
              caption="By school"
              rowHeader="School"
              rows={data.bySchool.map((school) => ({
                ...school,
                key: school.schoolId,
                label: (
                  <Link to={schoolDashboardPath(school.schoolId, filters)}>{school.name}</Link>
                ),
              }))}
            />
          )}
        </div>
      )}
    </DashboardWidget>
  );
}
