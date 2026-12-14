import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useMaterial, useMaterialOptions } from '@/hooks/use-study-material-queries';
import { normalizeApiError } from '@/services/api/api-error';

import { MaterialForm } from '../components/MaterialForm';
import { listPathFrom, STUDY_MATERIAL_PATHS } from '../paths';

import styles from '../StudyMaterials.module.css';

/** Create a material (`/new`) or change one (`/:materialId/edit`). */
export function StudyMaterialFormPage() {
  const { materialId } = useParams();
  const location = useLocation();
  const options = useMaterialOptions();
  const material = useMaterial(materialId ?? '');
  const [reloads, setReloads] = useState(0);
  const heading = materialId ? 'Edit study material' : 'New study material';
  const backTo = materialId
    ? STUDY_MATERIAL_PATHS.detail(materialId)
    : listPathFrom(location.state);

  if (options.isPending || (materialId !== undefined && material.isPending)) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  const failed = options.isError
    ? options
    : materialId !== undefined && material.isError
      ? material
      : null;
  if (failed) {
    const kind = normalizeApiError(failed.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title={heading} />
        <ErrorState
          title={kind === 'notFound' ? 'Material not found' : 'The form could not be loaded'}
          message={
            kind === 'forbidden' ? 'You do not have permission to change materials.' : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void failed.refetch()
          }
          retrying={failed.isFetching}
        />
        <Link to={backTo}>Back</Link>
      </div>
    );
  }
  if (!options.data) return null;
  const editing = materialId !== undefined ? (material.data ?? null) : null;
  if (editing && !editing.allowedActions.includes('EDIT')) {
    return (
      <div className={styles.page}>
        <PageHeader title={heading} />
        <Alert status="warning" title="This material cannot be edited">
          {editing.status === 'ARCHIVED'
            ? 'It is archived. Restore it to make changes.'
            : 'You cannot change this material.'}
        </Alert>
        <Link to={backTo}>Back to the material</Link>
      </div>
    );
  }
  return (
    <MaterialForm
      key={`${editing?.id ?? 'new'}:${String(reloads)}`}
      material={editing}
      options={options.data}
      backTo={backTo}
      reloading={material.isFetching}
      onReload={async () => {
        await material.refetch();
        setReloads((count) => count + 1);
      }}
    />
  );
}
