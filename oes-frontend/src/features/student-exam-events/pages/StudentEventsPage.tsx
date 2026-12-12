import { useState } from 'react';
import { Link } from 'react-router';
import { CalendarDays } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { STUDENT_EXAM_START_PATHS } from '@/features/student-exam-start/paths';
import { STUDENT_EVENTS_PAGE_SIZE, useStudentExamEvents } from '@/hooks/use-student-exam-events';

import { STUDENT_EXAM_EVENT_PATHS } from '../access';
import { formatStudentDateTime, studentState } from '../student-event-model';

import styles from '../StudentExamEvents.module.css';

/** The exam events of the student's category, each with where the student stands. */
export function StudentEventsPage() {
  const [page, setPage] = useState(1);
  const events = useStudentExamEvents(page);
  return (
    <div className={styles.page}>
      <PageHeader
        title="Exam schedule"
        description="Exams for your category, their registration deadlines and your slot."
      />
      {events.isPending && <Skeleton height="var(--size-dashboard-card-min)" />}
      {events.isError && (
        <ErrorState
          title="We couldn't load the exam schedule"
          message={
            events.error.kind === 'forbidden'
              ? 'You do not have permission to view the exam schedule.'
              : 'Check your connection and try again.'
          }
          onRetry={events.error.kind === 'forbidden' ? undefined : () => void events.refetch()}
          retrying={events.isFetching}
        />
      )}
      {events.data && events.data.items.length === 0 && (
        <EmptyState
          icon={CalendarDays}
          title="No exams scheduled yet"
          description="When an exam is scheduled for your category it appears here."
        />
      )}
      {events.data && events.data.items.length > 0 && (
        <ul className={styles.list} aria-label="Exam events">
          {events.data.items.map((event) => {
            const state = studentState(event);
            return (
              <li key={event.id}>
                <Card as="article">
                  <div className={styles.stack}>
                    <span className={styles.rowBetween}>
                      <Link to={STUDENT_EXAM_EVENT_PATHS.detail(event.id)} className={styles.name}>
                        {event.name}
                      </Link>
                      <Badge tone={state.tone} dot>
                        {state.label}
                      </Badge>
                    </span>
                    <span className={styles.muted}>
                      {event.category.name} · {event.level.name}
                    </span>
                    <span>
                      Exam: {formatStudentDateTime(event.startsAt)} to{' '}
                      {formatStudentDateTime(event.endsAt)}
                    </span>
                    <span>
                      Registration deadline: {formatStudentDateTime(event.registrationClosesAt)}
                    </span>
                    {event.myRegistration?.slot && (
                      <span className={styles.strong}>
                        Your slot: {formatStudentDateTime(event.myRegistration.slot.startsAt)}
                      </span>
                    )}
                    <span className={styles.muted}>{state.detail}</span>
                    {event.myRegistration !== null &&
                      event.myRegistration.status !== 'CANCELLED' &&
                      event.phase !== 'CANCELLED' && (
                        <Link to={STUDENT_EXAM_START_PATHS.detail(event.id)}>
                          Exam page: eligibility and start
                        </Link>
                      )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {events.data?.page && events.data.page.totalItems > STUDENT_EVENTS_PAGE_SIZE && (
        <Pagination
          page={page}
          pageSize={STUDENT_EVENTS_PAGE_SIZE}
          totalItems={events.data.page.totalItems}
          onPageChange={setPage}
        />
      )}
    </div>
  );
}
