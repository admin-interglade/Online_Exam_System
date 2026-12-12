import { useEffect, useRef } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { BookX } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Tag } from '@/components/common/Tag';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { DIFFICULTY_LABEL, TYPE_LABEL } from '@/constants/study-materials';
import { useRecordMaterialActivity } from '@/hooks/use-improvement-plan';
import { useStudentMaterial } from '@/hooks/use-study-material-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { logger } from '@/utils/logger';

import { DownloadButton } from '../components/DownloadButton';
import { MaterialViewer } from '../components/MaterialViewer';
import { listPathFrom } from '../paths';

import styles from '../StudentStudyMaterials.module.css';

/**
 * Opened from the improvement plan (location state carries the plan): tell the server once, after
 * the material has loaded, so the plan counts it as opened. A failure never affects reading.
 */
function useRecordPlanOpen(materialId: string, loaded: boolean, state: unknown) {
  const fromPlan =
    typeof state === 'object' &&
    state !== null &&
    'improvementPlanId' in state &&
    typeof state.improvementPlanId === 'string';
  const activity = useRecordMaterialActivity();
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (!fromPlan || !loaded || sent.current === materialId) return;
    sent.current = materialId;
    activity.mutate(
      { materialId, activityType: 'OPENED' },
      {
        onError: (error) => {
          logger.warn('Improvement plan activity was not recorded', error);
        },
      },
    );
  }, [fromPlan, loaded, materialId, activity]);
}

/** One material: its content, and a Download button only when downloads are allowed. */
export function StudentMaterialPage() {
  const { materialId = '' } = useParams();
  const location = useLocation();
  const material = useStudentMaterial(materialId);
  const backTo = listPathFrom(location.state);
  useRecordPlanOpen(materialId, material.isSuccess, location.state);
  const back = <Link to={backTo}>Back to study materials</Link>;

  if (material.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading the material">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (material.isError) {
    const kind = normalizeApiError(material.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="Study material" breadcrumbs={back} />
        {kind === 'notFound' ? (
          <EmptyState
            icon={BookX}
            title="This material is not available"
            description="It may have been removed or is not meant for you. Browse the library for other materials."
          />
        ) : (
          <ErrorState
            title="The material could not be loaded"
            onRetry={() => void material.refetch()}
            retrying={material.isFetching}
          />
        )}
      </div>
    );
  }

  const item = material.data;
  const topic = item.section
    ? `${item.section.name}${item.topic ? ` · ${item.topic.name}` : ''}`
    : null;
  return (
    <div className={styles.page}>
      <PageHeader
        title={item.title}
        description={item.description ?? undefined}
        breadcrumbs={back}
        actions={
          <DownloadButton
            materialId={item.id}
            allowed={item.downloadAllowed}
            onRefused={() => void material.refetch()}
          />
        }
      />
      <div className={styles.header}>
        <Tag label={TYPE_LABEL[item.type]} tone="primary" />
        {item.level && <Tag label={item.level.name} />}
        {item.category && <Tag label={item.category.name} />}
        {topic && <Tag label={topic} />}
        {item.difficulty && <Tag label={DIFFICULTY_LABEL[item.difficulty]} />}
        {!item.downloadAllowed && <Tag label="View only" />}
      </div>
      <Card as="section" aria-label="Material">
        <MaterialViewer
          material={item}
          refreshing={material.isFetching}
          onRefresh={() => void material.refetch()}
        />
      </Card>
    </div>
  );
}
