import { Link } from 'react-router';
import { BookOpen, CircleCheck } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { Tag } from '@/components/common/Tag';
import { DIFFICULTY_LABEL, TYPE_LABEL } from '@/constants/study-materials';
import { useAccess } from '@/hooks/use-access';
import { type PlanMaterial, type PlanStatus } from '@/types/improvement-plan';

import { PLAN_CONTENT } from '../content/improvement-plan-content';
import { canMarkDone } from '../progress-model';

import styles from '../ImprovementPlan.module.css';

/** Location state the study material page reads to record that this plan's material was opened. */
export interface PlanMaterialState {
  improvementPlanId: string;
}

export interface MaterialsSectionProps {
  planId: string;
  planStatus: PlanStatus;
  materials: readonly PlanMaterial[];
  busyMaterialId: string | null;
  /** The kind message for the last Mark as done that the server refused, by material. */
  messages: Readonly<Record<string, string>>;
  onMarkDone: (material: PlanMaterial) => void;
}

function MaterialCard({
  material,
  planId,
  planStatus,
  canOpen,
  busy,
  message,
  onMarkDone,
}: {
  material: PlanMaterial;
  planId: string;
  planStatus: PlanStatus;
  canOpen: boolean;
  busy: boolean;
  message: string | undefined;
  onMarkDone: () => void;
}) {
  const copy = PLAN_CONTENT.materials;
  const { progress } = material;
  const state: PlanMaterialState = { improvementPlanId: planId };
  const done = progress.completed || progress.state === 'COMPLETED';
  const markable = canMarkDone(progress, planStatus);
  const openLabel = done ? copy.review : progress.viewed ? copy.continue : copy.open;
  return (
    <li className={styles.item}>
      <div className={styles.headerRow}>
        <h3 className={styles.itemTitle}>{material.title}</h3>
        <Badge
          tone={done ? 'success' : progress.viewed ? 'info' : 'neutral'}
          icon={done ? <CircleCheck aria-hidden="true" /> : undefined}
        >
          {copy.state[done ? 'COMPLETED' : progress.state]}
        </Badge>
      </div>
      <div className={styles.tags}>
        <Tag label={TYPE_LABEL[material.type]} tone="primary" />
        {material.topic && <Tag label={material.topic} />}
        {material.difficulty && <Tag label={DIFFICULTY_LABEL[material.difficulty]} />}
      </div>
      {material.reason !== '' && <p className={styles.muted}>{material.reason}</p>}
      <div className={styles.actions}>
        {canOpen && (
          <Link
            to={`${ROUTES.STUDENT_STUDY_MATERIALS}/${encodeURIComponent(material.materialId)}`}
            state={state}
          >
            <BookOpen aria-hidden="true" /> {openLabel}
            <span className="srOnly">: {material.title}</span>
          </Link>
        )}
        {!done && (
          <Button
            size="sm"
            variant="secondary"
            disabled={!markable}
            loading={busy}
            onClick={onMarkDone}
            aria-label={`${copy.markDone}: ${material.title}`}
            title={markable ? undefined : copy.markDoneHint}
          >
            {copy.markDone}
          </Button>
        )}
      </div>
      {message && <Alert status="info">{message}</Alert>}
    </li>
  );
}

/** Recommended materials: the server's state per material, opened through the study library. */
export function MaterialsSection({
  planId,
  planStatus,
  materials,
  busyMaterialId,
  messages,
  onMarkDone,
}: MaterialsSectionProps) {
  const copy = PLAN_CONTENT.materials;
  const can = useAccess();
  const canOpen = can({ allPermissions: ['study-materials:view'] });
  return (
    <Card as="section" aria-label={copy.title} title={copy.title}>
      {materials.length === 0 ? (
        <p className={styles.message}>{copy.empty}</p>
      ) : (
        <ul className={styles.grid}>
          {materials.map((material) => (
            <MaterialCard
              key={material.materialId}
              material={material}
              planId={planId}
              planStatus={planStatus}
              canOpen={canOpen}
              busy={busyMaterialId === material.materialId}
              message={messages[material.materialId]}
              onMarkDone={() => {
                onMarkDone(material);
              }}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}
