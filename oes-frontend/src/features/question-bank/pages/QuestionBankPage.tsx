import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CheckCheck, FileUp, SearchX } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useNotify } from '@/hooks/use-notify';
import {
  useQuestionBank,
  useQuestionBankOptions,
  useReviewQuestions,
} from '@/hooks/use-question-bank-queries';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type QuestionBankQuery,
  type QuestionSummary,
  type ReviewDecision,
} from '@/types/question-bank';

import { MAX_REVIEW_BATCH, QUESTION_BANK_PATHS, QUESTION_REVIEW_ACCESS } from '../access';
import { QuestionFilters } from '../components/QuestionFilters';
import { RejectDialog } from '../components/RejectDialog';
import { ReviewStatusBadge } from '../components/ReviewStatusBadge';
import { DIFFICULTY_LABEL, formatDateTime } from '../labels';
import {
  DEFAULT_QUERY,
  describeOutcome,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readQuery,
  writeQuery,
} from '../list-model';

import styles from '../QuestionBank.module.css';

/** Imported questions wait here until a reviewer approves them for templates and exams. */
export function QuestionBankPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const notify = useNotify();
  const navigate = useNavigate();
  const can = useAccess();
  const canReview = can(QUESTION_REVIEW_ACCESS);
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const questions = useQuestionBank(query);
  const options = useQuestionBankOptions();
  const review = useReviewQuestions();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [rejecting, setRejecting] = useState<readonly string[] | null>(null);
  /** Remounts the filters (and their search box) when everything is cleared. */
  const [filtersKey, setFiltersKey] = useState(0);

  const update = (changes: Partial<QuestionBankQuery>, resetPage = true) => {
    setSelected(new Set());
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  const decide = async (ids: readonly string[], decision: ReviewDecision, reason?: string) => {
    try {
      const outcome = await review.mutateAsync({ questionIds: ids, decision, reason });
      setSelected(new Set());
      setRejecting(null);
      const message = describeOutcome(outcome);
      if (outcome.skippedCount > 0)
        notify.warning(message, { title: 'Some questions were skipped' });
      else notify.success(message, { title: decision === 'APPROVE' ? 'Approved' : 'Rejected' });
    } catch (error) {
      const failure = normalizeApiError(error);
      notify.error(
        failure.kind === 'forbidden'
          ? 'You do not have permission to review questions.'
          : 'The review could not be saved. Nothing was changed; try again.',
        { title: 'Review failed' },
      );
    }
  };

  const filtered = hasFilters(query);
  const page = questions.data?.page;
  const loadError = questions.isError ? normalizeApiError(questions.error) : null;
  const columns: DataTableColumn<QuestionSummary>[] = [
    {
      id: 'question',
      header: 'Question',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <Link to={QUESTION_BANK_PATHS.detail(item.id)} className={styles.name}>
            {item.stemPreview}
          </Link>
          {item.similarity && (
            <span className={styles.warning}>Possible duplicate: {item.similarity}</span>
          )}
        </span>
      ),
    },
    { id: 'category', header: 'Category', cell: (item) => item.category?.name ?? '—' },
    { id: 'level', header: 'Level', cell: (item) => item.examLevel?.name ?? 'Any level' },
    { id: 'topic', header: 'Topic', cell: (item) => item.topic ?? '—' },
    { id: 'difficulty', header: 'Difficulty', cell: (item) => DIFFICULTY_LABEL[item.difficulty] },
    { id: 'marks', header: 'Marks', cell: (item) => String(item.marks) },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => (
        <span className={styles.stack}>
          <ReviewStatusBadge status={item.reviewStatus} />
          {!item.isActive && <span className={styles.muted}>Inactive</span>}
        </span>
      ),
    },
    { id: 'createdAt', header: 'Added', cell: (item) => formatDateTime(item.createdAt) },
  ];
  const total = page?.totalItems ?? 0;
  const summary = page
    ? `${total.toLocaleString('en-IN')} ${total === 1 ? 'question' : 'questions'}`
    : '';

  return (
    <div className={styles.page}>
      <PageHeader
        title="Question bank"
        description="Imported questions wait for review. Only approved, active questions can be used by exam templates and exams."
        actions={
          <Button
            variant="secondary"
            leadingIcon={<FileUp aria-hidden="true" />}
            onClick={() => void navigate(ROUTES.QUESTION_IMPORT)}
          >
            Import questions
          </Button>
        }
      />
      {query.importId && (
        <Alert status="info" title="Showing one import">
          Only the questions of this import are listed.{' '}
          <Button
            variant="link"
            onClick={() => {
              update({ importId: null });
            }}
          >
            Show all questions
          </Button>
        </Alert>
      )}
      <DataTable
        caption="Questions"
        hideCaption
        columns={columns}
        rows={[...(questions.data?.items ?? [])]}
        getRowId={(item) => item.id}
        getRowLabel={(item) => item.stemPreview}
        loading={questions.isPending || (questions.isPlaceholderData && questions.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view the question bank.'
              : 'The questions could not be loaded.'
            : false
        }
        onRetry={() => void questions.refetch()}
        selection={
          canReview ? { selectedIds: selected, onSelectionChange: setSelected } : undefined
        }
        bulkActions={(ids) => (
          <>
            <Button
              size="sm"
              loading={review.isPending}
              disabled={ids.size > MAX_REVIEW_BATCH}
              onClick={() => void decide([...ids], 'APPROVE')}
            >
              Approve selected
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={review.isPending || ids.size > MAX_REVIEW_BATCH}
              onClick={() => {
                setRejecting([...ids]);
              }}
            >
              Reject selected
            </Button>
          </>
        )}
        pagination={
          page
            ? {
                page: query.page,
                pageSize: query.pageSize,
                totalItems: page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  update({ page: next }, false);
                },
                onPageSizeChange: (next) => {
                  update({ pageSize: next });
                },
              }
            : undefined
        }
        toolbar={
          <QuestionFilters
            key={filtersKey}
            query={query}
            options={options.data}
            summary={summary}
            filtered={filtered}
            onChange={update}
            onClear={() => {
              setSelected(new Set());
              setFiltersKey((key) => key + 1);
              setSearchParams(writeQuery(DEFAULT_QUERY), { replace: true });
            }}
          />
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No questions match"
              description="Try other filters, or go back to the review queue."
            />
          ) : (
            <EmptyState
              icon={CheckCheck}
              title="Nothing waits for review"
              description="Imported questions appear here until they are approved or rejected."
            />
          )
        }
      />
      <RejectDialog
        open={rejecting !== null}
        count={rejecting?.length ?? 0}
        pending={review.isPending}
        onReject={(reason) => {
          if (rejecting) void decide(rejecting, 'REJECT', reason);
        }}
        onCancel={() => {
          setRejecting(null);
        }}
      />
    </div>
  );
}
