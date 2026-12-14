import { useCallback } from 'react';

import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { GuardianConsentPrompt } from '@/features/guardian-consent/GuardianConsentPrompt';
import { useRefreshStudentDashboard, useStudentDashboard } from '@/hooks/use-student-dashboard';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';

import { ChallengeSection } from './sections/ChallengeSection';
import { CompetitionHero } from './sections/CompetitionHero';
import { EnrolledHero } from './sections/EnrolledHero';
import { FinalBanner } from './sections/FinalBanner';
import { JourneySection } from './sections/JourneySection';
import { LeaderboardPanel } from './sections/LeaderboardPanel';
import { MathLevelsSection } from './sections/MathLevelsSection';
import { PracticeSection } from './sections/PracticeSection';
import { RoundsSection } from './sections/RoundsSection';
import { WelcomeHeader } from './sections/WelcomeHeader';
import { isEnrolledInExam } from './student-dashboard-model';
import { STUDENT_DESTINATIONS } from './student-destinations';
import { ImprovementPlanCard } from './widgets/ImprovementPlanCard';
import { LevelInvitationCard } from './widgets/LevelInvitationCard';
import { LevelThreeCard } from './widgets/LevelThreeCard';
import { NotificationsCard } from './widgets/NotificationsCard';
import { ReattemptCard } from './widgets/ReattemptCard';
import { StudyMaterialsCard } from './widgets/StudyMaterialsCard';

import styles from './StudentDashboard.module.css';

/**
 * Student Dashboard Overview (R18, Figma "online-exam-portal" Student Dashboard). One request
 * loads every section; each renders the backend's data or its own empty state, so missing
 * sections never break the page. Explanatory copy (topics, challenge numbers, journey) is
 * placeholder content from `content/dashboard-content.ts` until it is admin-configurable.
 *
 * A student with a CONFIRMED place in the upcoming exam sees the enrolled layout: the competition
 * card with Start Official Examination and Start Practice beside their leaderboard standing, the
 * competition rounds and the maths topic levels.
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
  const updates = (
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
  );

  if (isEnrolledInExam(data.upcomingExam)) {
    const practice = data.practice;
    const canPractise = !(practice && practice.dailyLimit > 0 && practice.remainingToday === 0);
    return (
      <div className={styles.page}>
        <GuardianConsentPrompt />
        <div className={styles.enrolledTop}>
          <EnrolledHero
            data={data}
            displayName={displayName}
            receivedAt={dashboard.dataUpdatedAt}
            onWindowChange={onWindowChange}
          />
          <LeaderboardPanel
            leaderboard={data.leaderboard}
            latestResult={data.latestResult}
            level={data.level}
            displayName={displayName}
          />
        </div>
        <ChallengeSection />
        <RoundsSection />
        <MathLevelsSection canPractise={canPractise} />
        {updates}
        <FinalBanner practiceTo={STUDENT_DESTINATIONS.practice} />
      </div>
    );
  }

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
      <LevelInvitationCard />
      <LevelThreeCard />
      <ImprovementPlanCard />
      <ReattemptCard />
      <PracticeSection practice={data.practice} level={data.level} />
      <ChallengeSection />
      {updates}
      <JourneySection />
      <FinalBanner />
    </div>
  );
}
