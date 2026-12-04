import { useCallback } from 'react';

import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { GuardianConsentPrompt } from '@/features/guardian-consent/GuardianConsentPrompt';
import { useRefreshStudentDashboard, useStudentDashboard } from '@/hooks/use-student-dashboard';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';

import { LevelCard } from './widgets/LevelCard';
import { NotificationsCard } from './widgets/NotificationsCard';
import { PracticeCard } from './widgets/PracticeCard';
import { RegistrationCard } from './widgets/RegistrationCard';
import { ResultCard } from './widgets/ResultCard';
import { StudyMaterialsCard } from './widgets/StudyMaterialsCard';
import { UpcomingExamCard } from './widgets/UpcomingExamCard';

import styles from './StudentDashboard.module.css';

const SKELETON_CARDS = 6;

/**
 * Student Dashboard Overview (R18). One request loads every widget; each widget renders the
 * backend's data or its own empty state, so missing sections never break the page.
 */
export function StudentDashboardPage() {
  const user = useAppSelector(selectCurrentUser);
  const dashboard = useStudentDashboard();
  const refresh = useRefreshStudentDashboard();
  const onWindowChange = useCallback(() => void refresh(), [refresh]);

  const header = (
    <PageHeader
      title="Student dashboard"
      description={user ? `Welcome back, ${user.displayName}.` : undefined}
    />
  );

  if (dashboard.isPending) {
    return (
      <>
        {header}
        <div className={styles.grid} aria-busy="true" aria-label="Loading your dashboard">
          {Array.from({ length: SKELETON_CARDS }, (_, index) => (
            <Skeleton key={index} height="var(--size-dashboard-card-min)" />
          ))}
        </div>
      </>
    );
  }

  if (dashboard.isError) {
    return (
      <>
        {header}
        <ErrorState
          title="We couldn't load your dashboard"
          message={dashboard.error.userMessage}
          onRetry={() => void dashboard.refetch()}
          retrying={dashboard.isFetching}
        />
      </>
    );
  }

  const data = dashboard.data;
  return (
    <>
      {header}
      <GuardianConsentPrompt />
      <div className={styles.grid}>
        <RegistrationCard registration={data.registration} payment={data.payment} />
        <LevelCard level={data.level} />
        <UpcomingExamCard
          exam={data.upcomingExam}
          receivedAt={dashboard.dataUpdatedAt}
          onWindowChange={onWindowChange}
        />
        <PracticeCard practice={data.practice} />
        <ResultCard result={data.latestResult} leaderboard={data.leaderboard} />
        <NotificationsCard notifications={data.notifications} />
        <div className={styles.wide}>
          <StudyMaterialsCard materials={data.studyMaterials} />
        </div>
      </div>
    </>
  );
}
