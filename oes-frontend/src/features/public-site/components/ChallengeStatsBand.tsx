import { type CSSProperties } from 'react';

import { Reveal } from '@/components/common/Reveal';
import { cn } from '@/utils/class-names';

import { ADMIN_NOTES, CHALLENGE_STATS, type StatTone } from '../content/challenge-content';

import styles from './LandingSections.module.css';

const TONE: Record<StatTone, string | undefined> = {
  cyan: styles.statCyan,
  amber: styles.statAmber,
  green: styles.statGreen,
  pink: styles.statPink,
};

/** The challenge in numbers: levels, attempts, questions and time per attempt. */
export function ChallengeStatsBand() {
  return (
    <section id="stats" aria-labelledby="stats-title" className={styles.section}>
      <div className={styles.container}>
        <h2 id="stats-title" className="srOnly">
          The challenge in numbers
        </h2>
        <Reveal className={styles.band}>
          <dl className={styles.stats}>
            {CHALLENGE_STATS.map((stat) => (
              <div key={stat.id} className={cn(styles.stat, TONE[stat.tone])}>
                <dt className={styles.statLabel}>{stat.label}</dt>
                <dd className={styles.statValue}>
                  {stat.value}
                  {stat.unit && <small>{stat.unit}</small>}
                </dd>
                {stat.progress !== undefined && (
                  <dd
                    className={styles.statProgress}
                    aria-hidden="true"
                    style={{ '--progress': stat.progress } as CSSProperties}
                  />
                )}
              </div>
            ))}
          </dl>
        </Reveal>
        <p className={styles.note}>{ADMIN_NOTES.stats}</p>
      </div>
    </section>
  );
}
