import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, ArrowRight, ClipboardList, History } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Skeleton } from '@/components/loaders/Skeleton';
import { STUDENT_RESULTS_PATH } from '@/features/student-results/paths';
import { usePracticeReview } from '@/hooks/use-practice-test';

import { FactList } from '../components/FactList';
import { ResultLoadError } from '../components/ResultLoadError';
import { ReviewNavigator } from '../components/ReviewNavigator';
import { ReviewQuestion } from '../components/ReviewQuestion';
import { StudyMaterials } from '../components/StudyMaterials';
import { formatMarks, formatPercent, formatSubmitted, questionIndexFrom } from '../practice-model';
import { usePracticePaths } from '../use-practice-paths';

import styles from '../PracticeTest.module.css';

/**
 * The answers of a submitted practice test, one question at a time, with the correct answer, the
 * explanation and related study materials. The review is requested only here, after the backend
 * has confirmed the attempt is submitted (a 409 shows no answers), so correct answers are never
 * held in the browser while a test is running.
 */
export function PracticeReviewPage() {
  const { attemptId = '' } = useParams();
  const paths = usePracticePaths();
  const [params, setParams] = useSearchParams();
  const review = usePracticeReview(attemptId, true);
  const current = review.data?.attemptId === attemptId ? review.data : undefined;
  const total = current?.items.length ?? 0;
  const index = useMemo(() => questionIndexFrom(params.get('q'), total), [params, total]);

  const select = (next: number) => {
    setParams(
      (existing) => {
        const copy = new URLSearchParams(existing);
        copy.set('q', String(next + 1));
        return copy;
      },
      { replace: true },
    );
  };

  const heading = <PageHeader title="Review answers" />;
  if (review.isPending || (review.data && !current)) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading your review">
        {heading}
        <Skeleton height="var(--size-dashboard-hero-min)" />
      </div>
    );
  }
  if (review.isError) {
    return (
      <div className={styles.page}>
        {heading}
        <ResultLoadError
          error={review.error}
          what="review"
          attemptId={attemptId}
          paths={paths}
          onRetry={() => void review.refetch()}
          retrying={review.isFetching}
        />
      </div>
    );
  }
  if (!current) return null;

  const item = current.items[index];
  return (
    <div className={styles.page}>
      <PageHeader
        title="Review answers"
        description="See your answers next to the correct ones, with explanations."
      />

      <Card as="section" title="Summary">
        <FactList
          rows={[
            ...(current.categoryName ? [{ label: 'Category', value: current.categoryName }] : []),
            { label: 'Submitted', value: formatSubmitted(current.submittedAt) },
            {
              label: 'Score',
              value: `${formatMarks(current.score)} of ${formatMarks(current.totalMarks)} marks (${formatPercent(current.scorePercentage)})`,
            },
            { label: 'Questions', value: current.totalQuestions },
          ]}
        />
      </Card>

      {item ? (
        <>
          <ReviewNavigator items={current.items} current={index} onSelect={select} />
          <ReviewQuestion item={item} />
          <div className={styles.pager}>
            <Button
              variant="secondary"
              leadingIcon={<ArrowLeft aria-hidden="true" />}
              disabled={index === 0}
              onClick={() => {
                select(index - 1);
              }}
            >
              Previous question
            </Button>
            <span role="status" className={styles.note}>
              Question {item.questionNumber} of {total}
            </span>
            <Button
              variant="secondary"
              trailingIcon={<ArrowRight aria-hidden="true" />}
              disabled={index === total - 1}
              onClick={() => {
                select(index + 1);
              }}
            >
              Next question
            </Button>
          </div>
        </>
      ) : (
        <p className={styles.note}>This test has no questions to review.</p>
      )}

      <StudyMaterials materials={current.studyMaterials} headingId="review-materials" />

      <div className={styles.actions}>
        <Link to={paths.result(attemptId)}>
          <ClipboardList aria-hidden="true" /> Back to scorecard
        </Link>
        {!paths.isPublic && (
          <Link to={STUDENT_RESULTS_PATH}>
            <History aria-hidden="true" /> Practice history
          </Link>
        )}
        {paths.isPublic ? (
          <Link to={paths.home}>Practice again</Link>
        ) : (
          <Link to={ROUTES.DASHBOARD}>Back to dashboard</Link>
        )}
      </div>
    </div>
  );
}
