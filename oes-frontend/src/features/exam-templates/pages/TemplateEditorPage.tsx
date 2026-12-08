import { Link, useParams, useSearchParams } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useExamTemplate, useExamTemplateOptions } from '@/hooks/use-exam-template-queries';
import { normalizeApiError } from '@/services/api/api-error';

import { EXAM_TEMPLATE_CONTRACT, EXAM_TEMPLATE_PATHS, NOT_AVAILABLE } from '../access';
import { TemplateEditor } from '../components/TemplateEditor';

import styles from '../ExamTemplates.module.css';

function versionParam(value: string | null): number | null {
  const parsed = Number(value);
  return value !== null && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

/** Create a template (`/new`) or open one (`/:templateId`, optionally `?version=n`). */
export function TemplateEditorPage() {
  const { templateId } = useParams();
  const [searchParams] = useSearchParams();
  const version = versionParam(searchParams.get('version'));
  const creating = templateId === undefined;
  const available = creating ? EXAM_TEMPLATE_CONTRACT.create : EXAM_TEMPLATE_CONTRACT.browse;
  const options = useExamTemplateOptions(available);
  const template = useExamTemplate(templateId ?? '', version, available);
  const heading = creating ? 'New exam template' : 'Exam template';
  const back = <Link to={EXAM_TEMPLATE_PATHS.list}>Back to exam templates</Link>;

  if (!available) {
    return (
      <div className={styles.page}>
        <PageHeader title={heading} breadcrumbs={back} />
        <Alert status="info" title={NOT_AVAILABLE}>
          {creating
            ? 'Creating exam templates is not available yet.'
            : 'Exam templates cannot be opened yet.'}
        </Alert>
      </div>
    );
  }
  if (options.isPending || (!creating && template.isPending)) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  const failed = options.isError ? options : !creating && template.isError ? template : null;
  if (failed) {
    const kind = normalizeApiError(failed.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title={heading} breadcrumbs={back} />
        <ErrorState
          title={
            kind === 'notFound' ? 'Exam template not found' : 'The template could not be loaded'
          }
          message={
            kind === 'forbidden'
              ? 'You do not have permission to manage exam templates.'
              : kind === 'notFound'
                ? 'It may have been removed, or this version does not exist.'
                : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void failed.refetch()
          }
          retrying={failed.isFetching}
        />
      </div>
    );
  }
  if (!options.data) return null;
  const shown = creating ? null : (template.data ?? null);
  // A different version is a different form: remount instead of carrying entries across.
  const key = shown ? `${shown.id}:${String(shown.version)}` : 'new';
  return <TemplateEditor key={key} template={shown} options={options.data} />;
}
