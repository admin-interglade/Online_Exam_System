import { Link } from 'react-router';
import { ArrowRight, Sparkle, Star } from 'lucide-react';

import { type DashboardLevel, type DashboardPractice } from '@/types/student-dashboard';
import { cn } from '@/utils/class-names';

import { PRACTICE_FORMAT, PRACTICE_TOPICS, type TopicTone } from '../content/dashboard-content';
import { STUDENT_DESTINATIONS } from '../student-destinations';
import { DashboardAction } from '../widgets/DashboardAction';

import styles from '../StudentDashboard.module.css';

const TOPIC_TONE: Record<TopicTone, string | undefined> = {
  blue: styles.toneBlue,
  green: styles.toneGreen,
  violet: styles.toneViolet,
  amber: styles.toneAmber,
  pink: styles.tonePink,
};

const KEYS = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '.', '=', '+'];

export interface PracticeSectionProps {
  practice: DashboardPractice | null;
  level: DashboardLevel | null;
}

/** "Let's Practice!": today's practice allowance (from the backend) and the practice topics. */
export function PracticeSection({ practice, level }: PracticeSectionProps) {
  const limitReached =
    practice !== null && practice.dailyLimit > 0 && practice.remainingToday === 0;
  const usage = practice
    ? `${String(practice.usedToday)} of ${String(practice.dailyLimit)} used today`
    : null;

  return (
    <section id="practice" className={styles.practice} aria-labelledby="practice-title">
      <div className={styles.practiceCopy}>
        <p className={styles.modeChip}>
          Practice Mode{level?.current ? ` · ${level.current.name}` : ''}
        </p>
        <h2 id="practice-title" className={styles.sectionDisplay}>
          Let&apos;s Practice! <span aria-hidden="true">🧠</span>
        </h2>
        <p className={styles.lead}>Try some questions before your big challenge.</p>

        <ul className={styles.pills} aria-label="Practice format">
          {PRACTICE_FORMAT.map((item) => (
            <li key={item} className={styles.pill}>
              {item}
            </li>
          ))}
          {practice && (
            <li className={cn(styles.pill, styles.pillStrong)}>
              <span className={styles.pillValue}>{practice.remainingToday}</span> remaining today
            </li>
          )}
        </ul>

        {practice ? (
          <div className={styles.usage}>
            <progress
              className={styles.meter}
              max={Math.max(practice.dailyLimit, 1)}
              value={Math.min(practice.usedToday, practice.dailyLimit)}
              aria-label={usage ?? undefined}
            />
            <p className={styles.muted}>
              {practice.usedToday === 0
                ? `No practice tests taken yet today. ${usage ?? ''}.`
                : `${usage ?? ''}.`}
              {limitReached ? ' You have reached today’s limit.' : ''}
            </p>
          </div>
        ) : (
          <p className={styles.muted}>
            Your daily practice allowance appears here once practice tests are open.
          </p>
        )}

        <h3 className={styles.topicsTitle}>Topics you&apos;ll see</h3>
        <ul className={styles.topics}>
          {PRACTICE_TOPICS.map((topic) => (
            <li key={topic.id} className={cn(styles.topic, TOPIC_TONE[topic.tone])}>
              <span className={styles.topicIcon} aria-hidden="true">
                {topic.symbol}
              </span>
              {topic.label}
            </li>
          ))}
        </ul>

        <p className={styles.infoNote}>
          Practice is for learning. It does not affect your official ranking.
        </p>

        {!limitReached && (
          <DashboardAction
            to={STUDENT_DESTINATIONS.practice}
            icon={<ArrowRight aria-hidden="true" />}
            unavailableNote="Practice tests open here soon."
          >
            Start Practice
          </DashboardAction>
        )}
        {STUDENT_DESTINATIONS.practiceResults && (
          <p className={styles.muted}>
            <Link to={STUDENT_DESTINATIONS.practiceResults}>Practice history</Link>
          </p>
        )}
      </div>

      <div className={styles.calculatorArt} aria-hidden="true">
        <span className={styles.artCircle} />
        <Star className={cn(styles.artStar, styles.artStarLarge)} />
        <Star className={cn(styles.artStar, styles.artStarSmall)} />
        <Sparkle className={styles.artSparkle} />
        <span className={styles.artSeven}>7</span>
        <span className={styles.artPercent}>%</span>
        <span className={styles.artTriangle} />
        <div className={styles.calculator}>
          <span className={styles.calcDisplay}>24+18</span>
          <span className={styles.calcKeys}>
            {KEYS.map((key) => (
              <span
                key={key}
                className={cn(key === '0' && styles.calcKeyZero, key === '=' && styles.calcKeyEq)}
              >
                {key}
              </span>
            ))}
          </span>
        </div>
        <span className={styles.pencil} />
      </div>
    </section>
  );
}
