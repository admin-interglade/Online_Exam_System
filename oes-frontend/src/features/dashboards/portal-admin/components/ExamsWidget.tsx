import { Link } from 'react-router';
import { CalendarClock } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { useDashboardExams } from '@/hooks/use-admin-dashboard-queries';
import { type DashboardExam } from '@/types/admin-dashboard';

import { drillDown } from '../drill-down';
import { formatCount, formatInstant, humanizeStatus } from '../format';
import { DashboardWidget } from './DashboardWidget';

import styles from './dashboard.module.css';

function ExamItem({
  exam,
  live,
  timeZone,
}: {
  exam: DashboardExam;
  live: boolean;
  timeZone: string;
}) {
  const details = drillDown('examDetails', { id: exam.id });
  const figures = [
    { label: 'Registered', value: exam.confirmedRegistrations },
    { label: 'Attempts', value: exam.attempts.total },
    { label: 'In progress', value: exam.attempts.inProgress },
    { label: 'Submitted', value: exam.attempts.submitted },
    { label: 'Disqualified', value: exam.attempts.disqualified },
  ];
  return (
    <li className={styles.examItem}>
      <div className={styles.examHead}>
        <span className={styles.examTitle}>
          {details ? <Link to={details}>{exam.title}</Link> : exam.title}
        </span>
        <Badge size="sm" tone={live ? 'success' : 'info'} dot>
          {live ? 'Live' : humanizeStatus(exam.status)}
        </Badge>
      </div>
      <p className={styles.muted}>
        {exam.code} · {exam.categoryName} · {exam.levelName}
      </p>
      <p className={styles.muted}>
        {live ? 'Started' : 'Starts'} {formatInstant(exam.startsAt, timeZone)}
        {exam.endsAt && ` · ends ${formatInstant(exam.endsAt, timeZone)}`}
      </p>
      <dl className={styles.figures}>
        {figures.map((figure) => (
          <div key={figure.label} className={styles.figure}>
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
  phase,
  total,
  items,
  timeZone,
}: {
  title: string;
  phase: 'live' | 'upcoming';
  total: number;
  items: DashboardExam[];
  timeZone: string;
}) {
  const all = drillDown('exams', { phase });
  return (
    <div className={styles.block}>
      <h3 className={styles.blockTitle}>
        {title} <Badge size="sm">{formatCount(total)}</Badge>
      </h3>
      {items.length === 0 ? (
        <p className={styles.muted}>
          {phase === 'live' ? 'No exam is running right now.' : 'No exams are scheduled.'}
        </p>
      ) : (
        <ul className={styles.examList}>
          {items.map((exam) => (
            <ExamItem key={exam.id} exam={exam} live={phase === 'live'} timeZone={timeZone} />
          ))}
        </ul>
      )}
      {total > items.length && (
        <p className={styles.footnote}>
          {all ? (
            <Link to={all}>View all {formatCount(total)}</Link>
          ) : (
            `Showing ${items.length} of ${formatCount(total)}.`
          )}
        </p>
      )}
    </div>
  );
}

/** Section D: live and upcoming exams with registration and attempt counts. */
export function ExamsWidget({ available, timeZone }: { available: boolean; timeZone: string }) {
  const query = useDashboardExams(available);
  const data = query.data;
  const isEmpty = data !== undefined && data.live.total === 0 && data.upcoming.total === 0;

  return (
    <DashboardWidget
      title="Exams"
      icon={CalendarClock}
      description={`Live now and coming up. Times in ${timeZone}.`}
      available={available}
      query={query}
      empty={
        isEmpty
          ? {
              title: 'No live or upcoming exams',
              description: 'Scheduled and published exams will appear here.',
            }
          : null
      }
    >
      {data && (
        <div className={styles.stack}>
          <ExamList title="Live" phase="live" timeZone={timeZone} {...data.live} />
          <ExamList title="Upcoming" phase="upcoming" timeZone={timeZone} {...data.upcoming} />
        </div>
      )}
    </DashboardWidget>
  );
}
