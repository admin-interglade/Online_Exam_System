import { Link } from 'react-router';
import { CalendarClock } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import {
  SCHOOL_DASHBOARD_EXAM_LIMIT,
  useSchoolExams,
} from '@/hooks/use-school-admin-dashboard-queries';
import { widgetParams } from '@/services/school-admin-dashboard/school-admin-dashboard-service';
import { type ExamPhase, type SchoolDashboardExam } from '@/types/school-admin-dashboard';
import { type Tone } from '@/types/ui';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import { formatCount, formatInstant } from '../../portal-admin/format';
import { useSchoolDrillDown } from '../drill-down';
import { AppliedFilters } from './widget-parts';
import { type SchoolWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';

const PHASES: Record<ExamPhase, { label: string; tone: Tone }> = {
  UPCOMING: { label: 'Upcoming', tone: 'info' },
  LIVE: { label: 'Live now', tone: 'success' },
  COMPLETED: { label: 'Completed', tone: 'neutral' },
};

function ExamItem({ exam, timeZone }: { exam: SchoolDashboardExam; timeZone: string }) {
  const drillDown = useSchoolDrillDown();
  const target =
    exam.phase === 'COMPLETED'
      ? drillDown('examResults', { id: exam.examId })
      : drillDown('examDetails', { id: exam.examId });
  const phase = PHASES[exam.phase];
  const figures = [
    { label: 'Expected participants', value: exam.expectedParticipants },
    { label: 'Awaiting payment', value: exam.pendingPayment },
    { label: 'Eligible students', value: exam.eligibleStudents },
  ];
  return (
    <li className={dashboard.examItem}>
      <div className={dashboard.examHead}>
        <span className={dashboard.examTitle}>
          {target ? <Link to={target}>{exam.title}</Link> : exam.title}
        </span>
        <Badge size="sm" tone={phase.tone} dot>
          {phase.label}
        </Badge>
      </div>
      <p className={dashboard.muted}>
        {exam.code} · {exam.levelName} · {exam.categoryName}
      </p>
      <p className={dashboard.muted}>
        {formatInstant(exam.startsAt, timeZone)}
        {exam.endsAt && ` – ${formatInstant(exam.endsAt, timeZone)}`}
      </p>
      <dl className={dashboard.figures}>
        {figures.map((figure) => (
          <div key={figure.label} className={dashboard.figure}>
            <dt>{figure.label}</dt>
            <dd>{formatCount(figure.value)}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

function ExamList({
  title,
  list,
  empty,
  timeZone,
}: {
  title: string;
  list: { total: number; items: SchoolDashboardExam[] };
  empty: string;
  timeZone: string;
}) {
  return (
    <div className={dashboard.block}>
      <h3 className={dashboard.blockTitle}>
        {title} <Badge size="sm">{formatCount(list.total)}</Badge>
      </h3>
      {list.items.length === 0 ? (
        <p className={dashboard.muted}>{empty}</p>
      ) : (
        <ul className={dashboard.examList} aria-label={title}>
          {list.items.map((exam) => (
            <ExamItem key={exam.examId} exam={exam} timeZone={timeZone} />
          ))}
        </ul>
      )}
      {list.total > list.items.length && (
        <p className={dashboard.footnote}>
          Showing {formatCount(list.items.length)} of {formatCount(list.total)}.
        </p>
      )}
    </div>
  );
}

/** Section C: upcoming (and live) exams and recently completed ones, with participants. */
export function ExamsWidget({ available, supported, filters, timeZone }: SchoolWidgetProps) {
  const params = widgetParams(filters, supported, { limit: SCHOOL_DASHBOARD_EXAM_LIMIT });
  const query = useSchoolExams(params, available);
  const data = query.data;
  const isEmpty = data !== undefined && data.upcoming.total === 0 && data.completed.total === 0;

  return (
    <DashboardWidget
      title="Exams"
      icon={CalendarClock}
      description={
        <>
          Expected participants are your students with a confirmed registration.
          <AppliedFilters supported={supported} />
        </>
      }
      available={available}
      query={query}
      empty={
        isEmpty
          ? {
              title: 'No exams for your school',
              description: 'Exams your students can sit or have registered for appear here.',
            }
          : null
      }
      className={dashboard.wide}
    >
      {data && (
        <div className={dashboard.columns}>
          <ExamList
            title="Upcoming and live"
            list={data.upcoming}
            empty="No upcoming exams."
            timeZone={timeZone}
          />
          <ExamList
            title="Recently completed"
            list={data.completed}
            empty="No completed exams yet."
            timeZone={timeZone}
          />
        </div>
      )}
    </DashboardWidget>
  );
}
