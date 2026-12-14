import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Pencil } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { DIFFICULTY_LABEL, TYPE_LABEL, VISIBILITY_LABEL } from '@/constants/study-materials';
import { useAccess } from '@/hooks/use-access';
import { useMaterial } from '@/hooks/use-study-material-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type LifecycleAction, type MaterialAction } from '@/types/study-materials';
import { formatBytes } from '@/utils/format-bytes';

import { type ActionTarget, MaterialActionDialog } from '../components/MaterialActionDialog';
import { MaterialPreview } from '../components/MaterialPreview';
import { MaterialStatusBadge } from '../components/MaterialStatusBadge';
import { formatDateTime } from '../material-labels';
import { listPathFrom, STUDY_MATERIAL_PATHS } from '../paths';

import styles from '../StudyMaterials.module.css';

const LIFECYCLE: ReadonlyArray<{
  action: LifecycleAction;
  allowed: MaterialAction;
  label: string;
}> = [
  { action: 'publish', allowed: 'PUBLISH', label: 'Publish' },
  { action: 'unpublish', allowed: 'UNPUBLISH', label: 'Unpublish' },
  { action: 'archive', allowed: 'ARCHIVE', label: 'Archive' },
  { action: 'restore', allowed: 'RESTORE', label: 'Restore' },
];

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** One material with its details, what students would see, and the lifecycle actions. */
export function StudyMaterialDetailPage() {
  const { materialId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const can = useAccess();
  const canManage = can({ allPermissions: ['study-materials:manage'] });
  const material = useMaterial(materialId);
  const [target, setTarget] = useState<ActionTarget | null>(null);
  const backTo = listPathFrom(location.state);

  if (material.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (material.isError) {
    const kind = normalizeApiError(material.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="Study material" />
        <ErrorState
          title={kind === 'notFound' ? 'Material not found' : 'The material could not be loaded'}
          onRetry={kind === 'notFound' ? undefined : () => void material.refetch()}
          retrying={material.isFetching}
        />
        <Link to={backTo}>Back to the library</Link>
      </div>
    );
  }

  const item = material.data;
  const actions = canManage ? item.allowedActions : [];
  return (
    <div className={styles.page}>
      <PageHeader
        title={item.title}
        description={item.description ?? undefined}
        breadcrumbs={<Link to={backTo}>Back to the library</Link>}
        actions={
          <span className={styles.inline}>
            <MaterialStatusBadge status={item.status} />
            {actions.includes('EDIT') && (
              <Button
                variant="secondary"
                leadingIcon={<Pencil aria-hidden="true" />}
                onClick={() =>
                  void navigate(STUDY_MATERIAL_PATHS.edit(item.id), {
                    state: location.state as unknown,
                  })
                }
              >
                Edit
              </Button>
            )}
            {LIFECYCLE.filter((entry) => actions.includes(entry.allowed)).map((entry) => (
              <Button
                key={entry.action}
                variant={entry.action === 'archive' ? 'danger' : 'primary'}
                onClick={() => {
                  setTarget({ id: item.id, title: item.title, action: entry.action });
                }}
              >
                {entry.label}
              </Button>
            ))}
          </span>
        }
      />
      <Card as="section" aria-label="Details" title="Details">
        <dl className={styles.facts}>
          <Fact label="Type">{TYPE_LABEL[item.type]}</Fact>
          <Fact label="Level">{item.level?.name ?? '—'}</Fact>
          <Fact label="Category">{item.category?.name ?? '—'}</Fact>
          <Fact label="Section / topic">
            {item.section
              ? `${item.section.name}${item.topic ? ` / ${item.topic.name}` : ''}`
              : '—'}
          </Fact>
          <Fact label="Difficulty">
            {item.difficulty ? DIFFICULTY_LABEL[item.difficulty] : '—'}
          </Fact>
          <Fact label="Visibility">
            {VISIBILITY_LABEL[item.visibility.type]}
            {item.visibility.categories.length > 0 &&
              `: ${item.visibility.categories.map((entry) => entry.name).join(', ')}`}
          </Fact>
          <Fact label="Download">
            {item.type === 'ARTICLE' || item.type === 'VIDEO_LINK'
              ? 'Not applicable'
              : item.downloadAllowed
                ? 'Students may download'
                : 'View only'}
          </Fact>
          <Fact label="File">
            {item.fileName
              ? `${item.fileName}${item.fileSize !== null ? ` (${formatBytes(item.fileSize)})` : ''}`
              : '—'}
          </Fact>
          <Fact label="Published">{formatDateTime(item.publishedAt)}</Fact>
          <Fact label="Last updated">{formatDateTime(item.updatedAt)}</Fact>
          <Fact label="Created">{`${formatDateTime(item.createdAt)}${item.createdBy ? ` by ${item.createdBy}` : ''}`}</Fact>
        </dl>
      </Card>
      <Card
        as="section"
        aria-label="Preview"
        title="Preview"
        description="What a student would see."
      >
        <MaterialPreview material={item} />
      </Card>
      <MaterialActionDialog
        target={target}
        onClose={() => {
          setTarget(null);
        }}
      />
    </div>
  );
}
