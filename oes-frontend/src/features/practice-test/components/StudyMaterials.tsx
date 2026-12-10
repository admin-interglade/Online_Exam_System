import { ExternalLink } from 'lucide-react';

import { type StudyMaterial } from '@/types/practice-test';
import { safeHttpsUrl } from '@/utils/safe-url';

import styles from '../PracticeTest.module.css';

/**
 * Related learning resources. Every link is checked first: only an absolute `https:` URL becomes
 * a link (opened in a new tab without leaking the opener); anything else is shown as plain
 * text, never as something clickable. An empty list says so.
 */
export function StudyMaterials({
  materials,
  headingId,
}: {
  materials: readonly StudyMaterial[];
  headingId: string;
}) {
  return (
    <section aria-labelledby={headingId} className={styles.stack}>
      <h2 id={headingId}>Related study materials</h2>
      {materials.length === 0 ? (
        <p className={styles.note}>No related study materials available.</p>
      ) : (
        <ul className={styles.materials}>
          {materials.map((material) => {
            const href = safeHttpsUrl(material.url);
            return (
              <li key={material.id} className={styles.material}>
                <p className={styles.materialTitle}>{material.title}</p>
                {material.description && (
                  <p className={styles.materialText}>{material.description}</p>
                )}
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    View study material
                    <span className={styles.srOnly}>: {material.title} (opens in a new tab)</span>
                    <ExternalLink aria-hidden="true" />
                  </a>
                ) : (
                  <span className={styles.note}>This material has no safe link to open.</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
