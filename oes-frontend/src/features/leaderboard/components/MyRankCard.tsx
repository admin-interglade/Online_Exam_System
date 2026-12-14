import { type Ref } from 'react';
import { UserRound } from 'lucide-react';

import { type StudentPosition } from '@/types/leaderboard';
import { cn } from '@/utils/class-names';

import { formatCount, formatPercentage, formatScore } from '../leaderboard-model';

import styles from '../Leaderboard.module.css';

export const MY_RANK_ID = 'leaderboard-my-rank';

export interface MyRankCardProps {
  position: StudentPosition;
  /** e.g. "Overall ranking" or "School ranking". */
  scopeLabel: string;
  /** Briefly emphasised after "My rank" is used. */
  highlighted: boolean;
  ref?: Ref<HTMLElement>;
}

/**
 * The student's own position, from the server's `studentPosition` (never derived from rows).
 * Shown below the table when the student is not on the page being viewed.
 */
export function MyRankCard({ position, scopeLabel, highlighted, ref }: MyRankCardProps) {
  return (
    <section
      ref={ref}
      id={MY_RANK_ID}
      tabIndex={-1}
      aria-labelledby={`${MY_RANK_ID}-title`}
      className={cn(styles.myRank, highlighted && styles.flash)}
    >
      <span className={styles.myRankIcon} aria-hidden="true">
        <UserRound />
      </span>
      <div className={styles.myRankBody}>
        <h2 id={`${MY_RANK_ID}-title`} className={styles.myRankTitle}>
          Your rank
        </h2>
        <p className={styles.muted}>
          {scopeLabel}: #{position.rank} of {formatCount(position.totalRanked)}
        </p>
      </div>
      <dl className={styles.myRankFacts}>
        <div>
          <dt>Rank</dt>
          <dd>{position.rank}</dd>
        </div>
        <div>
          <dt>Score</dt>
          <dd>{formatScore(position.score)}</dd>
        </div>
        <div>
          <dt>Percentage</dt>
          <dd>{formatPercentage(position.percentage)}</dd>
        </div>
        <div>
          <dt>Percentile</dt>
          <dd>{formatScore(position.percentile)}</dd>
        </div>
      </dl>
    </section>
  );
}
