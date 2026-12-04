import { useCallback } from 'react';

import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { GuardianConsentPrompt } from '@/features/guardian-consent/GuardianConsentPrompt';
import { useRefreshStudentDashboard, useStudentDashboard } from '@/hooks/use-student-dashboard';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';

import { ChallengeSection } from './sections/ChallengeSection';
import { CompetitionHero } from './sections/CompetitionHero';
import { FinalBanner } from './sections/FinalBanner';
import { JourneySection } from './sections/JourneySection';
import { PracticeSection } from './sections/PracticeSection';
import { WelcomeHeader } from './sections/WelcomeHeader';
import { NotificationsCard } from './widgets/NotificationsCard';
import { StudyMaterialsCard } from './widgets/StudyMaterialsCard';

import styles from './StudentDashboard.module.css';

/**
 * Student Dashboard Overview (R18, Figma "online-exam-portal" Student Dashboard). One request
 * loads every section; each renders the backend's data or its own empty state, so missing
 * sections never break the page. Explanatory copy (topics, challenge numbers, journey) is
 * placeholder content from `content/dashboard-content.ts` until it is admin-configurable.
 */
export function StudentDashboardPage() {
  const user = useAppSelector(selectCurrentUser);
  const displayName = user?.displayName ?? null;
  const dashboard = useStudentDashboard();
  const refresh = useRefreshStudentDashboard();
  const onWindowChange = useCallback(() => void refresh(), [refresh]);

  if (dashboard.isPending) {
    return (
      <div className={styles.page}>
        <WelcomeHeader displayName={displayName} />
        <div className={styles.loading} aria-busy="true" aria-label="Loading your dashboard">
          <Skeleton height="var(--size-dashboard-hero-min)" />
          <Skeleton height="var(--size-dashboard-card-min)" />
          <Skeleton height="var(--size-dashboard-card-min)" />
        </div>
      </div>
    );
  }

  if (dashboard.isError) {
    return (
      <div className={styles.page}>
        <WelcomeHeader displayName={displayName} />
        <ErrorState
          title="We couldn't load your dashboard"
          message={dashboard.error.userMessage}
          onRetry={() => void dashboard.refetch()}
          retrying={dashboard.isFetching}
        />
      </div>
    );
  }

  const data = dashboard.data;
  return (
    <div className={styles.page}>
      <WelcomeHeader displayName={displayName} level={data.level} />
      <GuardianConsentPrompt />
      <CompetitionHero
        data={data}
        displayName={displayName}
        receivedAt={dashboard.dataUpdatedAt}
        onWindowChange={onWindowChange}
      />
      <PracticeSection practice={data.practice} level={data.level} />
      <ChallengeSection />
      <section className={styles.section} aria-labelledby="updates-title">
        <h2 id="updates-title" className={styles.sectionTitle}>
          Updates for You <span aria-hidden="true">📣</span>
        </h2>
        <p className={styles.sectionSubtitle}>
          Announcements, notifications and study materials picked for your level.
        </p>
        <div className={styles.updates}>
          <NotificationsCard notifications={data.notifications} />
          <StudyMaterialsCard materials={data.studyMaterials} />
        </div>
      </section>
      <JourneySection />
      <FinalBanner />
    </div>
  );
}
