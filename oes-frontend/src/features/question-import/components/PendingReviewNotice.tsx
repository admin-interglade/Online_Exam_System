import { Link } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { type ImportResult } from '@/types/question-import';

/**
 * Imported questions are saved as PENDING_REVIEW and cannot be used by templates or exams until
 * approved, so the next step is offered right after the import.
 */
export function PendingReviewNotice({ result }: { result: ImportResult }) {
  const pending = result.summary.pendingReviewCount ?? 0;
  if (!result.importId || pending === 0) return null;
  const params = new URLSearchParams({ importId: result.importId, reviewStatus: 'PENDING_REVIEW' });
  return (
    <Alert
      status="info"
      title={`${String(pending)} ${pending === 1 ? 'question is' : 'questions are'} pending review`}
      action={<Link to={`${ROUTES.QUESTION_BANK}?${params.toString()}`}>Review now</Link>}
    >
      Imported questions cannot be used in exam templates or exams until they are approved in the
      question bank.
    </Alert>
  );
}
