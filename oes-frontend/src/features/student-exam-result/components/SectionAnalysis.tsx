import { BarChart3 } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { type SectionAnalysis as Section } from '@/types/exam-evaluation';

import { formatMarks, formatNumber, formatPercent, formatSigned } from '../result-model';
import { PerformanceComparison } from './PerformanceComparison';

import styles from '../StudentResult.module.css';

function Difference({ value }: { value: number | null }) {
  if (value === null) return <>—</>;
  const tone = value > 0 ? styles.ahead : value < 0 ? styles.behind : undefined;
  return <span className={tone}>{formatSigned(value)}</span>;
}

function SectionCard({ section }: { section: Section }) {
  return (
    <li className={styles.section} aria-label={section.name}>
      <div className={styles.sectionHeader}>
        <h3>{section.name}</h3>
        <strong>{formatMarks(section.marksObtained, section.maxMarks)}</strong>
      </div>
      <dl className={styles.stats}>
        <dt>Your score</dt>
        <dd>{formatMarks(section.marksObtained, section.maxMarks)}</dd>
        <dt>Percentage</dt>
        <dd>{formatPercent(section.percentage)}</dd>
        <dt>Correct</dt>
        <dd>{section.correctCount}</dd>
        <dt>Incorrect</dt>
        <dd>{section.incorrectCount}</dd>
        <dt>Unanswered</dt>
        <dd>{section.unansweredCount}</dd>
        <dt>Section average</dt>
        <dd>{section.averageScore === null ? '—' : formatNumber(section.averageScore)}</dd>
        <dt>Topper score</dt>
        <dd>{section.topperScore === null ? '—' : formatNumber(section.topperScore)}</dd>
        <dt>Difference from average</dt>
        <dd>
          <Difference value={section.differenceFromAverage} />
        </dd>
        <dt>Difference from topper</dt>
        <dd>
          <Difference value={section.differenceFromTopper} />
        </dd>
      </dl>
      <PerformanceComparison section={section} />
    </li>
  );
}

/**
 * Section-wise performance: one card per section with the anonymous comparison. Handles its own
 * loading and error states for a backend that lazy-loads the sections.
 */
export function SectionAnalysis({
  sections,
  loading = false,
  failed = false,
  onRetry,
  retrying = false,
}: {
  sections: readonly Section[];
  loading?: boolean;
  failed?: boolean;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <Card
      as="section"
      aria-label="Section-wise performance"
      title="Section-wise performance"
      description="Averages and topper scores are anonymous figures of all ranked candidates."
    >
      {loading ? (
        <div aria-busy="true" aria-label="Loading the section analysis">
          <Skeleton variant="block" height="var(--space-24)" />
        </div>
      ) : failed ? (
        <ErrorState
          title="We couldn't load the section analysis"
          message="Check your connection and try again."
          onRetry={onRetry}
          retrying={retrying}
        />
      ) : sections.length === 0 ? (
        <EmptyState
          icon={BarChart3}
          title="Section analysis is not available"
          description="This exam has no section-wise breakdown."
        />
      ) : (
        <ul className={styles.sections}>
          {sections.map((section) => (
            <SectionCard key={section.sectionId} section={section} />
          ))}
        </ul>
      )}
    </Card>
  );
}
