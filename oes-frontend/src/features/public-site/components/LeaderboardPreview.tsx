import { ArrowRight, Flame, Rocket } from 'lucide-react';

import { CtaLink } from '@/components/buttons/CtaLink';
import { Reveal } from '@/components/common/Reveal';
import { useExamSchedules } from '@/hooks/use-public-site-queries';
import { SAMPLE_DATA_SOURCES } from '@/services/public-site/public-site-service';
import { cn } from '@/utils/class-names';

import { LEADERBOARD_PREVIEW } from '../content/challenge-content';
import { competitionOpening, openingText, PUBLIC_RANKING_PATH } from './leaderboard-model';

import styles from './LandingSections.module.css';

/**
 * "Who's Rising to the Top?": a blurred demo leaderboard with the opening date. The rows are
 * sample names, hidden from assistive tech and labelled as a demo, never real results. The date
 * comes from the published exam schedules (sample schedules are not real, so they are ignored),
 * and "View Live Ranking" appears only once a ranking screen exists (M19).
 */
export function LeaderboardPreview() {
  const schedules = useExamSchedules();
  const opensOn = openingText(
    SAMPLE_DATA_SOURCES.examSchedules ? { kind: 'unknown' } : competitionOpening(schedules.data),
  );

  return (
    <section id="leaderboard" aria-labelledby="leaderboard-title" className={styles.section}>
      <div className={cn(styles.container, styles.split)}>
        <Reveal className={styles.splitCopy}>
          <h2 id="leaderboard-title" className={styles.titleLeft}>
            Who&apos;s Rising to the Top? <Flame aria-hidden="true" className={styles.flame} />
          </h2>
          <p className={styles.subtitleLeft}>Leaderboard opens when the competition begins.</p>
          {PUBLIC_RANKING_PATH && (
            <CtaLink
              to={PUBLIC_RANKING_PATH}
              variant="secondary"
              size="md"
              trailingIcon={<ArrowRight />}
            >
              View Live Ranking
            </CtaLink>
          )}
        </Reveal>
        <Reveal order={1} className={styles.board}>
          <p className="srOnly">
            Demo preview, not real results. {LEADERBOARD_PREVIEW.opensLabel}: {opensOn}
          </p>
          <div aria-hidden="true">
            <p className={styles.boardTag}>Demo preview • not real results</p>
            <ol className={styles.boardRows}>
              {LEADERBOARD_PREVIEW.rows.map((row) => (
                <li
                  key={row.rank}
                  className={cn(styles.boardRow, row.rank === 1 && styles.boardRowTop)}
                >
                  <span className={styles.boardRank}>{row.rank}</span>
                  <span className={cn(styles.boardAvatar, styles[`avatar${String(row.rank)}`])}>
                    {row.name.charAt(0)}
                  </span>
                  <span className={styles.boardName}>
                    {row.name}
                    {row.note && <small>{row.note}</small>}
                  </span>
                  <span className={styles.boardPoints}>{row.points} pts</span>
                </li>
              ))}
            </ol>
            <span className={styles.boardBadge}>
              <Rocket />
              <span>
                <small>{LEADERBOARD_PREVIEW.opensLabel}</small>
                {opensOn}
              </span>
            </span>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
