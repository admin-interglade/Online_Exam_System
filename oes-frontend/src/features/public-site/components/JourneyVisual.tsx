import { Award, Check, Trophy } from 'lucide-react';

import { cn } from '@/utils/class-names';

import { EXAM_LEVELS } from '../content/landing-content';

import styles from './JourneyVisual.module.css';

/**
 * Decorative illustration of the three-level journey for the hero. Hidden from assistive
 * tech: the same information is presented as real content in the Exam Levels section.
 */
export function JourneyVisual() {
  return (
    <div className={styles.stage} aria-hidden="true">
      <div className={styles.card}>
        <p className={styles.cardTitle}>Your exam journey</p>
        <ol className={styles.steps}>
          {EXAM_LEVELS.map((level, index) => {
            const Icon = level.icon;
            return (
              <li
                key={level.id}
                className={cn(styles.step, index === 0 && styles.stepDone)}
                style={{ animationDelay: `calc(${index + 1} * var(--duration-stagger) * 2)` }}
              >
                <span className={styles.stepIcon}>{index === 0 ? <Check /> : <Icon />}</span>
                <span className={styles.stepText}>
                  <span className={styles.stepLevel}>{level.level}</span>
                  <span className={styles.stepTitle}>{level.title}</span>
                </span>
                <span className={styles.stepMode}>{level.mode}</span>
              </li>
            );
          })}
        </ol>
      </div>
      <span className={cn(styles.chip, styles.chipTop)}>
        <Award />
        Certificate earned
      </span>
      <span className={cn(styles.chip, styles.chipBottom)}>
        <Trophy />
        Leaderboard updated
      </span>
    </div>
  );
}
