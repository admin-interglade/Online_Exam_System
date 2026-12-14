import { Download, FileText } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { useScorecardDownload } from '@/features/student-exam-result/use-scorecard-download';
import { type PastExam } from '@/types/my-exams';

import {
  COPY,
  formatExamDate,
  percentageText,
  qualificationView,
  resultStatusView,
  scoreText,
} from '../my-exams-model';
import { type ExamAction, ExamActionButtons } from './ExamActionButtons';
import { ExamStatusBadge } from './ExamStatusBadge';

import styles from '../MyExams.module.css';

export interface PastExamCardProps {
  exam: PastExam;
  onViewResult: (attemptId: string) => void;
}

/**
 * One past exam. Score, percentage and qualification appear only for a published result (the
 * server sends nothing else); a pending or withheld one reads "Result Pending". View Result and
 * Download Scorecard appear only when the backend says they are available.
 */
export function PastExamCard({ exam, onViewResult }: PastExamCardProps) {
  const published = exam.resultStatus === 'PUBLISHED';
  const score = published ? scoreText(exam) : null;
  const percentage = published ? percentageText(exam) : null;
  const titleId = `past-${exam.attemptId ?? exam.examId}`;

  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <header className={styles.cardHeader}>
        <div className={styles.titleBlock}>
          <h3 id={titleId} className={styles.cardTitle}>
            {exam.examName}
          </h3>
          <p className={styles.level}>
            {exam.levelName}
            {exam.attemptNumber !== null && exam.attemptNumber > 1
              ? ` · Attempt ${String(exam.attemptNumber)}`
              : ''}
          </p>
        </div>
        <ExamStatusBadge view={resultStatusView(exam.resultStatus)} />
      </header>

      <dl className={styles.facts}>
        <div>
          <dt>Date</dt>
          <dd>{formatExamDate(exam.examDate) || '—'}</dd>
        </div>
        {score ? (
          <div>
            <dt>Score</dt>
            <dd>{score}</dd>
          </div>
        ) : null}
        {percentage ? (
          <div>
            <dt>Percentage</dt>
            <dd>{percentage}</dd>
          </div>
        ) : null}
        {published && exam.qualificationStatus ? (
          <div>
            <dt>Status</dt>
            <dd>
              <ExamStatusBadge view={qualificationView(exam.qualificationStatus)} />
            </dd>
          </div>
        ) : null}
      </dl>

      {exam.resultStatus === 'PENDING' ? (
        <div className={styles.pending} role="note">
          <p className={styles.pendingTitle}>{COPY.resultPending.title}</p>
          <p className={styles.note}>{COPY.resultPending.message}</p>
        </div>
      ) : null}

      <PastExamActions exam={exam} onViewResult={onViewResult} />
    </article>
  );
}

/** View Result and Download Scorecard, each only when the backend allows it. */
function PastExamActions({ exam, onViewResult }: PastExamCardProps) {
  const attemptId = exam.attemptId;
  if (!attemptId || (!exam.hasResult && !exam.hasScorecard)) return null;
  return exam.hasScorecard ? (
    <ScorecardActions
      attemptId={attemptId}
      hasResult={exam.hasResult}
      onViewResult={onViewResult}
    />
  ) : (
    <ExamActionButtons className={styles.actions} actions={[viewResult(attemptId, onViewResult)]} />
  );
}

function viewResult(attemptId: string, onViewResult: (attemptId: string) => void): ExamAction {
  return {
    id: 'result',
    label: 'View Result',
    icon: <FileText aria-hidden="true" />,
    variant: 'primary',
    onClick: () => onViewResult(attemptId),
  };
}

/** Reuses the scorecard download of the result page (OES-79): a fresh signed link per click. */
function ScorecardActions({
  attemptId,
  hasResult,
  onViewResult,
}: {
  attemptId: string;
  hasResult: boolean;
  onViewResult: (attemptId: string) => void;
}) {
  const scorecard = useScorecardDownload(attemptId);
  return (
    <>
      <ExamActionButtons
        className={styles.actions}
        actions={[
          ...(hasResult ? [viewResult(attemptId, onViewResult)] : []),
          {
            id: 'scorecard',
            label: 'Download Scorecard',
            icon: <Download aria-hidden="true" />,
            onClick: () => void scorecard.download(),
            loading: scorecard.downloading,
          },
        ]}
      />
      {scorecard.error ? (
        <Alert status="error" title="Download failed" onDismiss={scorecard.clearError}>
          {scorecard.error}
        </Alert>
      ) : null}
    </>
  );
}
