import { Lock, Unlock } from 'lucide-react';

import { Reveal } from '@/components/common/Reveal';
import { Section } from '@/components/marketing/Section';
import { cn } from '@/utils/class-names';

import { EXAM_LEVELS } from '../content/landing-content';

import styles from './LevelsSection.module.css';

export interface LevelsSectionProps {
  headingLevel?: 1 | 2;
}

/** Exam Levels: the three rounds, how each is taken and who can enter it. */
export function LevelsSection({ headingLevel }: LevelsSectionProps) {
  return (
    <Section
      id="levels"
      eyebrow="Exam levels"
      title="Rise through three levels"
      description="Each level builds on the last. Qualify in one round to unlock the next."
      tone="muted"
      headingLevel={headingLevel}
    >
      <ol className={styles.levels}>
        {EXAM_LEVELS.map((level, index) => {
          const Icon = level.icon;
          const isOpen = index === 0;
          const AccessIcon = isOpen ? Unlock : Lock;
          return (
            <li key={level.id} className={styles.item}>
              <Reveal order={index} className={styles.reveal}>
                <div className={styles.card}>
                  <div className={styles.top}>
                    <span className={styles.number} aria-hidden="true">
                      {index + 1}
                    </span>
                    <span
                      className={cn(styles.mode, level.mode === 'In person' && styles.inPerson)}
                    >
                      <Icon aria-hidden="true" />
                      {level.mode}
                    </span>
                  </div>
                  <h3 className={styles.title}>
                    {level.level}
                    <span className={styles.subtitle}>{level.title}</span>
                  </h3>
                  <p className={styles.summary}>{level.summary}</p>
                  <ul className={styles.facts}>
                    {level.facts.map((fact) => (
                      <li key={fact}>{fact}</li>
                    ))}
                  </ul>
                  <p className={cn(styles.access, isOpen && styles.accessOpen)}>
                    <AccessIcon aria-hidden="true" />
                    {level.access}
                  </p>
                </div>
              </Reveal>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}
