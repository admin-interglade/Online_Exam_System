import { cn } from '@/utils/class-names';

import { JOURNEY_ROUNDS, type RoundTone } from '../content/dashboard-content';

import styles from '../StudentDashboard.module.css';

const ROUND_TONE: Record<RoundTone, string | undefined> = {
  teal: styles.roundTeal,
  blue: styles.roundBlue,
  violet: styles.roundViolet,
  gold: styles.roundGold,
};

/** "Your Journey to the Top" for enrolled students: the competition rounds, in order. */
export function RoundsSection() {
  return (
    <section className={styles.section} aria-labelledby="journey-title">
      <h2 id="journey-title" className={styles.sectionTitle}>
        Your Journey to the Top <span aria-hidden="true">🚀</span>
      </h2>
      <p className={styles.sectionSubtitle}>
        These are competition rounds. Levels (topics) are separate and can be attempted in any
        order.
      </p>
      <ol className={styles.rounds}>
        {JOURNEY_ROUNDS.map((round) => (
          <li key={round.id} className={cn(styles.round, ROUND_TONE[round.tone])}>
            <span className={styles.roundMarker} aria-hidden="true">
              {round.marker}
            </span>
            <div className={styles.roundCard}>
              <p className={styles.roundEyebrow}>
                {round.eyebrow} <span aria-hidden="true">{round.emoji}</span>
              </p>
              <h3 className={styles.roundTitle}>{round.title}</h3>
              <p className={styles.roundBody}>{round.body}</p>
              <p className={styles.roundFoot}>
                <span>{round.focus}</span>
                <span className={styles.roundStage}>{round.stage}</span>
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
