import { type ReactNode } from 'react';

import { Reveal } from '@/components/common/Reveal';
import { cn } from '@/utils/class-names';

import styles from './Section.module.css';

export interface SectionProps {
  /** Anchor id; the heading gets `${id}-title` and labels the section. */
  id: string;
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  /** `muted` adds a tinted band to separate neighbouring sections. */
  tone?: 'default' | 'muted';
  /** Heading level, so the section can sit on a page that has its own h1. */
  headingLevel?: 1 | 2;
  children: ReactNode;
}

/** Full-width landing section with a centred column and an eyebrow/title/description heading. */
export function Section({
  id,
  eyebrow,
  title,
  description,
  tone = 'default',
  headingLevel = 2,
  children,
}: SectionProps) {
  const titleId = `${id}-title`;
  const Heading = `h${headingLevel}` as const;

  return (
    <section id={id} aria-labelledby={titleId} className={cn(styles.section, styles[tone])}>
      <div className={styles.container}>
        <Reveal className={styles.heading}>
          {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
          <Heading id={titleId} className={styles.title}>
            {title}
          </Heading>
          {description && <p className={styles.description}>{description}</p>}
        </Reveal>
        {children}
      </div>
    </section>
  );
}
