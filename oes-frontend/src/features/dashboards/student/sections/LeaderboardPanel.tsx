import { Link } from 'react-router';
import { ArrowRight, Crown, Trophy } from 'lucide-react';

import {
  type DashboardLatestResult,
  type DashboardLeaderboard,
  type DashboardLevel,
} from '@/types/student-dashboard';
import { cn } from '@/utils/class-names';

import { initials, QUALIFICATION_LABELS } from '../student-dashboard-model';
import { STUDENT_DESTINATIONS } from '../student-destinations';

import styles from '../StudentDashboard.module.css';

export interface LeaderboardPanelProps {
  leaderboard: DashboardLeaderboard | null;
  latestResult: DashboardLatestResult | null;
  level: DashboardLevel | null;
  displayName: string | null;
}

const PODIUM = [
  { place: 2, label: 'Silver medalist', className: styles.podiumSilver },
  { place: 1, label: 'Tournament champion', className: styles.podiumGold },
  { place: 3, label: 'Bronze medalist', className: styles.podiumBronze },
] as const;

/**
 * The leaderboard panel beside the enrolled banner. The dashboard API reports only the student's
 * own rank (never other students' names or scores), so the podium is decorative and unnamed and
 * the panel shows the student's own standing. "View full leaderboard" appears once a ranking
 * screen exists.
 */
export function LeaderboardPanel({
  leaderboard,
  latestResult,
  level,
  displayName,
}: LeaderboardPanelProps) {
  const qualification = level?.qualification
    ? QUALIFICATION_LABELS[level.qualification.status]
    : null;
  const rankingHref = STUDENT_DESTINATIONS.ranking;

  return (
    <section className={styles.board} aria-labelledby="leaderboard-title">
      <div className={styles.boardHead}>
        <h2 id="leaderboard-title" className={styles.boardTitle}>
          Leaderboard
        </h2>
        <ul className={styles.boardChips} aria-label="Your level">
          {level?.current && <li className={styles.boardChip}>{level.current.name}</li>}
          {level?.current && qualification && (
            <li className={styles.boardChipAlt} title={qualification.description}>
              {qualification.label}
            </li>
          )}
        </ul>
      </div>

      <div className={styles.podium} aria-hidden="true">
        {PODIUM.map((step) => (
          <div key={step.place} className={cn(styles.podiumStep, step.className)}>
            {step.place === 1 && <Crown className={styles.podiumCrown} />}
            <span className={styles.podiumAvatar}>
              <Trophy />
            </span>
            <span className={styles.podiumBlock}>
              <strong>#{step.place}</strong>
              <small>{step.label}</small>
            </span>
          </div>
        ))}
      </div>

      {leaderboard ? (
        <div className={styles.boardYou}>
          <span className={styles.boardRank}>#{leaderboard.rank}</span>
          <span className={styles.boardAvatar} aria-hidden="true">
            {displayName ? initials(displayName) : '?'}
          </span>
          <span className={styles.boardName}>
            <span>
              {displayName ?? 'You'} <span className={styles.youBadge}>You</span>
            </span>
            {leaderboard.scopeLabel && <small>Ranked within {leaderboard.scopeLabel}</small>}
          </span>
          <span className={styles.boardScore}>
            {latestResult?.kind === 'EXAM' && latestResult.percentage != null
              ? `${latestResult.percentage.toFixed(1)}%`
              : ''}
          </span>
        </div>
      ) : (
        <p className={styles.boardEmpty}>
          Your rank appears here once your first official result is published.
        </p>
      )}

      <p className={styles.boardFoot}>
        {leaderboard?.totalParticipants != null
          ? `${String(leaderboard.totalParticipants)} contestants ranked. Podium places are announced with the results.`
          : 'Podium places are announced with the results.'}
      </p>
      {rankingHref && (
        <Link to={rankingHref} className={styles.boardLink}>
          View full leaderboard <ArrowRight aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}
