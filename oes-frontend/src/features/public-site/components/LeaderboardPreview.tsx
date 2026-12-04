import { ArrowRight, Flame, Rocket } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Reveal } from '@/components/common/Reveal';
import { cn } from '@/utils/class-names';

import { LEADERBOARD_PREVIEW } from '../content/challenge-content';

import styles from './LandingSections.module.css';

/**
 * "Who's Rising to the Top?": a blurred demo leaderboard with the opening date. The rows are
 * sample names, hidden from assistive tech and labelled as a demo, never real results.
 */
export function LeaderboardPreview() {
  return (
    <section id="leaderboard" aria-labelledby="leaderboard-title" className={styles.section}>
      <div className={cn(styles.container, styles.split)}>
        <Reveal className={styles.splitCopy}>
          <h2 id="leaderboard-title" className={styles.titleLeft}>
            Who&apos;s Rising to the Top? <Flame aria-hidden="true" className={styles.flame} />
          </h2>
          <p className={styles.subtitleLeft}>Leaderboard opens when the competition begins.</p>
          <CtaLink to={ROUTES.LOGIN} variant="secondary" size="md" trailingIcon={<ArrowRight />}>
            View Live Ranking
          </CtaLink>
        </Reveal>
        <Reveal order={1} className={styles.board}>
          <p className="srOnly">
            Demo preview, not real results. {LEADERBOARD_PREVIEW.opensLabel}:{' '}
            {LEADERBOARD_PREVIEW.opensOn}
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
                {LEADERBOARD_PREVIEW.opensOn}
              </span>
            </span>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
