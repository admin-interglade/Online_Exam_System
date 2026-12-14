import { Alert } from '@/components/alerts/Alert';

import { type OpsFailure } from '../operations-model';

/** The error and success banners every operations screen shows above its content. */
export function Feedback({
  failure,
  notice,
}: {
  failure: OpsFailure | null;
  notice: string | null;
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
        <Alert status="success" title="Done">
          {notice}
        </Alert>
      )}
    </>
  );
}
