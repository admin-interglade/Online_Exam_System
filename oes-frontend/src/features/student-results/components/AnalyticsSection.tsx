import { Card } from '@/components/common/Card';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { StudyMaterials } from '@/features/practice-test/components/StudyMaterials';
import { useStudentAnalytics } from '@/hooks/use-student-results';
import { type ResultFilters } from '@/types/student-results';

import { ScoreTrend } from './ScoreTrend';
import { SectionPerformanceSection, TopicPerformanceSection } from './TopicPerformanceSection';

import styles from '../StudentResults.module.css';

/**
 * Progress and performance for the same filters as the history. It loads and fails on its own:
 * if it cannot be loaded the history stays on screen, with a retry here. Not rendered at all
 * when there is no history (the parent passes `enabled` false).
 */
export function AnalyticsSection({
  filters,
  enabled,
}: {
  filters: ResultFilters;
  enabled: boolean;
}) {
  const analytics = useStudentAnalytics(filters, enabled);
  if (!enabled) return null;

  if (analytics.isError) {
    return (
      <Card as="section" title="Your progress">
        <ErrorState
          title="Your progress could not be loaded"
          message={analytics.error.userMessage}
          onRetry={analytics.error.isClientError ? undefined : () => void analytics.refetch()}
          retrying={analytics.isFetching}
        />
      </Card>
    );
  }
  if (analytics.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading your progress">
        <Skeleton height="var(--size-dashboard-hero-min)" />
      </div>
    );
  }

  const data = analytics.data;
  return (
    <section aria-label="Progress and performance" className={styles.analytics}>
      <ScoreTrend trend={data.trend} trendLimit={data.trendLimit} />
      <SectionPerformanceSection available={data.sectionsAvailable} sections={data.sections} />
      <TopicPerformanceSection
        available={data.topicsAvailable}
        topics={data.topics}
        thresholds={data.thresholds}
      />
      <Card as="section">
        <StudyMaterials materials={data.studyMaterials} headingId="history-materials" />
      </Card>
    </section>
  );
}
