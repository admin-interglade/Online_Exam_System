import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';

import { cn } from '@/utils/class-names';

import { MATH_LEVELS, type TopicTone } from '../content/dashboard-content';
import { STUDENT_DESTINATIONS } from '../student-destinations';

import styles from '../StudentDashboard.module.css';

const LEVEL_TONE: Record<TopicTone, string | undefined> = {
  blue: styles.toneBlue,
  green: styles.toneGreen,
  violet: styles.toneViolet,
  amber: styles.toneAmber,
  pink: styles.tonePink,
};

export interface MathLevelsSectionProps {
  /** False once today's practice limit is reached: the Practise links are then hidden. */
  canPractise: boolean;
}

/**
 * "Your Math Levels": the mathematics topics. The topic list is placeholder content until it is
 * admin-configurable, and the backend does not track attempts per topic yet, so no attempt
 * counts or completion are shown; each card leads to practice.
 */
export function MathLevelsSection({ canPractise }: MathLevelsSectionProps) {
  const practiceHref = canPractise ? STUDENT_DESTINATIONS.practice : null;
  return (
    <section className={styles.section} aria-labelledby="levels-title">
      <h2 id="levels-title" className={styles.sectionTitle}>
        Your Math Levels <span className={styles.levelsTag}>Topics</span>
      </h2>
      <p className={styles.sectionSubtitle}>
        Levels are maths topics. Practise each one in any order.
      </p>
      <ul className={styles.levels}>
        {MATH_LEVELS.map((level, index) => (
          <li
            key={level.id}
            className={cn(
              styles.levelCard,
              LEVEL_TONE[level.tone],
              index === MATH_LEVELS.length - 1 && styles.levelCardWide,
            )}
          >
            <span className={styles.topicIcon} aria-hidden="true">
              {level.symbol}
            </span>
            <div className={styles.levelCopy}>
              <h3 className={styles.levelTitle}>{level.title}</h3>
              <p className={styles.levelBody}>{level.description}</p>
            </div>
            {practiceHref && (
              <Link
                to={practiceHref}
                className={styles.levelLink}
                aria-label={`Practise ${level.title}`}
              >
                Practise <ArrowRight aria-hidden="true" />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
