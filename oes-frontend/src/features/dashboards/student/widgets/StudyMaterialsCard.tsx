import { Link } from 'react-router';
import { BookOpen, ExternalLink } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { Tag } from '@/components/common/Tag';
import { EmptyState } from '@/components/feedback/EmptyState';
import { useAccess } from '@/hooks/use-access';
import { type DashboardStudyMaterial } from '@/types/student-dashboard';

import { materialLink } from '../student-dashboard-model';
import { STUDENT_DESTINATIONS } from '../student-destinations';

import styles from '../StudentDashboard.module.css';

const TYPE_LABELS = {
  PDF: 'PDF',
  DOCUMENT: 'Document',
  VIDEO: 'Video',
  IMAGE: 'Image',
  LINK: 'Link',
} as const;

/** Recommended study materials, as returned by the backend (no recommendation logic here). */
export function StudyMaterialsCard({ materials }: { materials: DashboardStudyMaterial[] }) {
  const title = 'Recommended study materials';
  const can = useAccess();
  const libraryPath = can({ allPermissions: ['study-materials:view'] })
    ? STUDENT_DESTINATIONS.studyMaterials
    : null;
  const library = libraryPath && <Link to={libraryPath}>Browse all study materials</Link>;
  if (materials.length === 0) {
    return (
      <Card as="section" aria-label={title} title={title}>
        <EmptyState
          icon={BookOpen}
          title="No recommendations yet"
          description="Study materials picked for your level will appear here."
          action={library || undefined}
        />
      </Card>
    );
  }

  return (
    <Card as="section" aria-label={title} title={title}>
      <ul className={styles.list}>
        {materials.map((material) => {
          const link = materialLink(material.url);
          return (
            <li key={material.id} className={styles.listItem}>
              <p className={styles.itemTitle}>
                {link?.external && (
                  <a href={link.href} target="_blank" rel="noopener noreferrer">
                    {material.title}
                    <ExternalLink aria-hidden="true" className={styles.inlineIcon} />
                    <span className="srOnly"> (opens in a new tab)</span>
                  </a>
                )}
                {link && !link.external && <Link to={link.href}>{material.title}</Link>}
                {!link && material.title}
              </p>
              {material.description && <p className={styles.muted}>{material.description}</p>}
              <div className={styles.tags}>
                {material.materialType && <Tag label={TYPE_LABELS[material.materialType]} />}
                {material.category && <Tag label={material.category} />}
              </div>
            </li>
          );
        })}
      </ul>
      {library && <p className={styles.muted}>{library}</p>}
    </Card>
  );
}
