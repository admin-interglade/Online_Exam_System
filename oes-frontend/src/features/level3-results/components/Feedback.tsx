import { Alert } from '@/components/alerts/Alert';

import { type ResultsFailure } from '../level3-results-model';

/** The error and success banners every Level 3 results tab shows above its content. */
export function Feedback({
  failure,
  notice,
  noticeTitle = 'Done',
}: {
  failure: ResultsFailure | null;
  notice: string | null;
  noticeTitle?: string;
}) {
  return (
    <>
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
          {failure.issues.length > 0 && (
            <ul>
              {failure.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      {notice && (
        <Alert status="success" title={noticeTitle}>
          {notice}
        </Alert>
      )}
    </>
  );
}
