import { useState } from 'react';
import { useParams } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { useAccess } from '@/hooks/use-access';
import { useNotify } from '@/hooks/use-notify';
import {
  useQuestion,
  useQuestionBankOptions,
  useReviewQuestions,
  useUpdateQuestion,
} from '@/hooks/use-question-bank-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type ReviewDecision } from '@/types/question-bank';

import { QUESTION_EDIT_ACCESS, QUESTION_REVIEW_ACCESS } from '../access';
import { QuestionEditForm } from '../components/QuestionEditForm';
import { QuestionSummaryCard } from '../components/QuestionSummaryCard';
import { RejectDialog } from '../components/RejectDialog';
import { ReviewStatusBadge } from '../components/ReviewStatusBadge';
import { describeSaveFailure } from '../edit-model';
import { formatDateTime } from '../labels';
import { describeOutcome } from '../list-model';

import styles from '../QuestionBank.module.css';

/** One question: review it, correct it before approval, or (de)activate it after. */
export function QuestionDetailPage() {
  const { questionId = '' } = useParams();
  const notify = useNotify();
  const can = useAccess();
  const question = useQuestion(questionId);
  const options = useQuestionBankOptions();
  const review = useReviewQuestions();
  const activation = useUpdateQuestion(questionId);
  const [rejecting, setRejecting] = useState(false);

  if (question.isPending) return <p className={styles.muted}>Loading the question…</p>;
  if (question.isError) {
    const failure = normalizeApiError(question.error);
    return (
      <ErrorState
        title={
          failure.kind === 'notFound' ? 'Question not found' : 'The question could not be loaded'
        }
        message={
          failure.kind === 'notFound'
            ? 'It may belong to another organization or have been removed.'
            : 'Try again.'
        }
        onRetry={failure.kind === 'notFound' ? undefined : () => void question.refetch()}
        retrying={question.isFetching}
      />
    );
  }

  const data = question.data;
  const status = data.reviewStatus;
  const canReview = can(QUESTION_REVIEW_ACCESS);
  const canEdit = can(QUESTION_EDIT_ACCESS);
  const decide = async (decision: ReviewDecision, reason?: string) => {
    try {
      const outcome = await review.mutateAsync({ questionIds: [data.id], decision, reason });
      setRejecting(false);
      if (outcome.skippedCount > 0)
        notify.warning(describeOutcome(outcome), { title: 'Nothing changed' });
      else
        notify.success(describeOutcome(outcome), {
          title: decision === 'APPROVE' ? 'Approved' : 'Rejected',
        });
    } catch {
      notify.error('The review could not be saved. Try again.', { title: 'Review failed' });
    }
  };
  const toggleActive = async () => {
    try {
      await activation.mutateAsync({ isActive: !data.isActive, expectedUpdatedAt: data.updatedAt });
      notify.success(
        data.isActive
          ? 'The question will no longer be drawn into exams.'
          : 'The question can be drawn into exams again.',
        { title: data.isActive ? 'Deactivated' : 'Activated' },
      );
    } catch (error) {
      const failure = describeSaveFailure(error);
      notify.error(failure.message, { title: failure.title });
      if (failure.reload) void question.refetch();
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Review question"
        description={<ReviewStatusBadge status={status} />}
        actions={
          canReview && (
            <span className={styles.inline}>
              {status !== 'APPROVED' && (
                <Button loading={review.isPending} onClick={() => void decide('APPROVE')}>
                  Approve
                </Button>
              )}
              {(status === 'PENDING_REVIEW' || status === 'DRAFT') && (
                <Button
                  variant="danger"
                  disabled={review.isPending}
                  onClick={() => {
                    setRejecting(true);
                  }}
                >
                  Reject
                </Button>
              )}
            </span>
          )
        }
      />
      {data.review.reviewedAt && (
        <Alert
          status={status === 'REJECTED' ? 'warning' : 'info'}
          title={status === 'REJECTED' ? 'Rejected' : 'Reviewed'}
        >
          {`${data.review.reviewedBy?.name ?? 'Someone'} on ${formatDateTime(data.review.reviewedAt)}.`}
          {data.review.reason && ` Reason: ${data.review.reason}`}
        </Alert>
      )}
      {status === 'APPROVED' && (
        <Alert
          status={data.isActive ? 'success' : 'info'}
          title={data.isActive ? 'Usable in templates and exams' : 'Inactive'}
          action={
            canEdit ? (
              <Button
                variant="secondary"
                size="sm"
                loading={activation.isPending}
                onClick={() => void toggleActive()}
              >
                {data.isActive ? 'Deactivate' : 'Activate'}
              </Button>
            ) : undefined
          }
        >
          {data.isActive
            ? 'Approved questions cannot be edited, because exams may already use them. Deactivate it to stop new exams from drawing it.'
            : 'This question is not drawn into new exams. Papers that already contain it are not changed.'}
        </Alert>
      )}
      <QuestionSummaryCard question={data} />
      {canEdit && status !== 'APPROVED' && (
        <QuestionEditForm
          key={data.updatedAt}
          question={data}
          levels={options.data?.examLevels ?? []}
          onReload={() => void question.refetch()}
        />
      )}
      <RejectDialog
        open={rejecting}
        count={1}
        pending={review.isPending}
        onReject={(reason) => void decide('REJECT', reason)}
        onCancel={() => {
          setRejecting(false);
        }}
      />
    </div>
  );
}
