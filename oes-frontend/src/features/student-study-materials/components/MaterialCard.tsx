import { Link } from 'react-router';
import { FileDown, FileLock2 } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { Tag } from '@/components/common/Tag';
import { DIFFICULTY_LABEL, TYPE_LABEL } from '@/constants/study-materials';
import { type StudentMaterialSummary } from '@/types/study-materials';

import { type ListReturnState, STUDENT_STUDY_MATERIAL_PATHS } from '../paths';

import styles from '../StudentStudyMaterials.module.css';

/** One material in the library: title, a short description and its classification. */
export function MaterialCard({
  material,
  returnState,
}: {
  material: StudentMaterialSummary;
  returnState: ListReturnState;
}) {
  const topic = material.section
    ? `${material.section.name}${material.topic ? ` · ${material.topic.name}` : ''}`
    : null;
  return (
    <Card as="article" aria-label={material.title} className={styles.card}>
      <h2 className={styles.cardTitle}>
        <Link to={STUDENT_STUDY_MATERIAL_PATHS.detail(material.id)} state={returnState}>
          {material.title}
        </Link>
      </h2>
      {material.description && <p className={styles.description}>{material.description}</p>}
      <div className={styles.tags}>
        <Tag label={TYPE_LABEL[material.type]} tone="primary" />
        {material.level && <Tag label={material.level.name} />}
        {material.category && <Tag label={material.category.name} />}
        {topic && <Tag label={topic} />}
        {material.difficulty && <Tag label={DIFFICULTY_LABEL[material.difficulty]} />}
        {material.downloadAllowed ? (
          <Tag label="Downloadable" tone="success" icon={<FileDown aria-hidden="true" />} />
        ) : (
          <Tag label="View only" icon={<FileLock2 aria-hidden="true" />} />
        )}
      </div>
    </Card>
  );
}
