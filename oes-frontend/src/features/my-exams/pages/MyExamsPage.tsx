import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router';

import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useMyExams, useRefreshMyExams } from '@/hooks/use-my-exams';
import { type MyExamsTab, type PastExam, type UpcomingExam } from '@/types/my-exams';

import { EmptyExamState } from '../components/EmptyExamState';
import { ExamFilters, type ExamFilterValues } from '../components/ExamFilters';
import { ExamPagination } from '../components/ExamPagination';
import { ExamTabs } from '../components/ExamTabs';
import { PastExamCard } from '../components/PastExamCard';
import { UpcomingExamCard } from '../components/UpcomingExamCard';
import { COPY, serverOffsetMs } from '../my-exams-model';
import { MY_EXAMS_PATHS } from '../paths';
import { useCalendarDownload, useStartExam } from '../use-exam-actions';
import { useMyExamsQuery } from '../use-my-exams-query';

import styles from '../MyExams.module.css';

/**
 * My Exams: the student's upcoming and past exams in two tabs, with level, exam-cycle and name
 * filters and server-side pages (all kept in the URL). Only the selected tab is fetched. Every
 * state, flag and score is the backend's; the page formats them and counts down on the
 * server-aligned clock.
 */
export function MyExamsPage() {
  const navigate = useNavigate();
  const { query, update } = useMyExamsQuery();
  const exams = useMyExams(query);
  const refresh = useRefreshMyExams();
  const starter = useStartExam();
  const calendar = useCalendarDownload();

  const data = exams.data;
  const offsetMs = useMemo(
    () => (data ? serverOffsetMs(data.serverTime, exams.dataUpdatedAt) : 0),
    [data, exams.dataUpdatedAt],
  );
  const onWindowChange = useCallback(() => void refresh(), [refresh]);
  const onViewResult = useCallback(
    (attemptId: string) => void navigate(MY_EXAMS_PATHS.result(attemptId)),
    [navigate],
  );

  const filters: ExamFilterValues = { level: query.level, examCycle: query.examCycle, q: query.q };
  const filtered = Boolean(query.level ?? query.examCycle ?? query.q);
  const list = query.tab === 'upcoming' ? data?.upcoming : data?.past;
  // A placeholder from the other tab has no list for this one: show the loading state.
  const loading = exams.isPending || (exams.isPlaceholderData && !list);

  let content;
  if (loading) {
    content = <ExamListSkeleton />;
  } else if (exams.isError && !list) {
    content = (
      <ErrorState
        title={COPY.loadError.title}
        message={COPY.loadError.message}
        onRetry={() => void exams.refetch()}
        retrying={exams.isFetching}
      />
    );
  } else if (!list || list.items.length === 0) {
    content = <EmptyExamState tab={query.tab} filtered={filtered} />;
  } else {
    content = (
      <>
        <ul className={styles.list} aria-busy={exams.isFetching}>
          {query.tab === 'upcoming'
            ? (list.items as UpcomingExam[]).map((exam) => (
                <li key={exam.examId}>
                  <UpcomingExamCard
                    exam={exam}
                    offsetMs={offsetMs}
                    onWindowChange={onWindowChange}
                    onStart={(item, kind) => void starter.start(item, kind)}
                    starting={starter.pendingExamId === exam.examId}
                    onAddToCalendar={(item) => void calendar.download(item)}
                    downloadingCalendar={calendar.pendingExamId === exam.examId}
                    error={starter.error?.examId === exam.examId ? starter.error.message : null}
                    onDismissError={starter.clearError}
                  />
                </li>
              ))
            : (list.items as PastExam[]).map((exam) => (
                <li key={exam.attemptId ?? `missed-${exam.examId}`}>
                  <PastExamCard exam={exam} onViewResult={onViewResult} />
                </li>
              ))}
        </ul>
        <ExamPagination
          pagination={list.pagination}
          onPageChange={(page) => update({ page })}
          disabled={exams.isFetching}
        />
      </>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader title={COPY.pageTitle} description={COPY.intro} />
      <ExamFilters
        levels={data?.filters.levels ?? []}
        examCycles={data?.filters.examCycles ?? []}
        value={filters}
        onChange={(changes) => update(changes)}
      />
      <ExamTabs value={query.tab} onChange={(tab: MyExamsTab) => update({ tab })}>
        <div className={styles.panel}>{content}</div>
      </ExamTabs>
    </div>
  );
}

function ExamListSkeleton() {
  return (
    <ul className={styles.list} aria-busy="true" aria-label="Loading your exams">
      {[0, 1, 2].map((index) => (
        <li key={index} className={styles.card}>
          <Skeleton width="50%" />
          <Skeleton width="30%" />
          <Skeleton variant="block" height="var(--space-16)" />
        </li>
      ))}
    </ul>
  );
}
