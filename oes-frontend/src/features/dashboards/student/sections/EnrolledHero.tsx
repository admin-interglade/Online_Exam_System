import { Link } from 'react-router';
import { ArrowRight, Check, Plus, Star } from 'lucide-react';

import { type StudentDashboard } from '@/types/student-dashboard';
import { cn } from '@/utils/class-names';

import { ENROLLED_WELCOME } from '../content/dashboard-content';
import {
  firstName,
  formatCountdown,
  formatDateRange,
  formatDateTime,
} from '../student-dashboard-model';
import { STUDENT_DESTINATIONS } from '../student-destinations';
import { type CompetitionPhase, useCompetitionPhase } from '../use-competition-phase';
import { DashboardAction } from '../widgets/DashboardAction';

import styles from '../StudentDashboard.module.css';

export interface EnrolledHeroProps {
  data: StudentDashboard;
  displayName: string | null;
  /** When the dashboard response arrived (ms): the base for the server's relative seconds. */
  receivedAt: number;
  /** Asks the backend for fresh state when a window opens or closes on screen. */
  onWindowChange: () => void;
}

const BADGE: Record<CompetitionPhase, string> = {
  NONE: 'Registered',
  NOT_OPEN: 'Upcoming',
  OPEN: 'Live now',
  CLOSED: 'Closed',
};

const BODY: Record<CompetitionPhase, string> = {
  NONE: 'Your next official examination will appear here as soon as it is scheduled.',
  NOT_OPEN:
    'Your place is confirmed. Think fast, solve smart and get ready to climb the leaderboard.',
  OPEN: 'Your challenge has begun. Think fast, solve smart and climb the national leaderboard.',
  CLOSED: 'The exam window has closed. Your result appears here once it is available.',
};

/**
 * The enrolled student's banner (Figma "Student Dashboard", enrolled state): the greeting, the
 * competition card with Start Official Examination and Start Practice, and the entry tiles. The
 * student only sees it with a CONFIRMED place in the exam; Start Official Examination is a link
 * only while the backend says `canStart`, and the exam page checks eligibility again.
 */
export function EnrolledHero({ data, displayName, receivedAt, onWindowChange }: EnrolledHeroProps) {
  const { upcomingExam: exam, practice, leaderboard, latestResult } = data;
  const { phase, opensIn, closesIn, windowClosedOnScreen, canStart } = useCompetitionPhase(
    exam,
    receivedAt,
    onWindowChange,
  );
  const practiceLimitReached =
    practice !== null && practice.dailyLimit > 0 && practice.remainingToday === 0;

  return (
    <div className={styles.enrolledMain}>
      <header className={styles.enrolledWelcome}>
        <div className={styles.enrolledWelcomeCopy}>
          <h1 className={styles.welcomeTitle}>
            {displayName ? `Welcome back, ${firstName(displayName)}!` : 'Welcome back!'}{' '}
            <span aria-hidden="true">👋</span>
          </h1>
          <p className={styles.enrolledGreeting}>{ENROLLED_WELCOME[phase]}</p>
        </div>
        <div className={styles.enrolledArt} aria-hidden="true">
          <span className={styles.enrolledArtBlob} />
          <span className={styles.enrolledArtPi}>π</span>
          <Plus className={cn(styles.enrolledArtMark, styles.enrolledArtPlusA)} />
          <Plus className={cn(styles.enrolledArtMark, styles.enrolledArtPlusB)} />
          <Star className={styles.enrolledArtStar} />
          <span className={styles.enrolledArtLaptop}>
            <span className={styles.enrolledArtScreen}>12 × 6</span>
          </span>
        </div>
      </header>

      <section className={styles.enrolledCard} aria-labelledby="competition-title">
        <div className={styles.heroBadges}>
          <span className={cn(styles.enrolledBadge, phase === 'OPEN' && styles.enrolledBadgeLive)}>
            <span className={styles.liveDot} aria-hidden="true" />
            {BADGE[phase]}
          </span>
          {exam && (
            <span className={styles.enrolledDate}>
              {formatDateRange(exam.startsAt, exam.endsAt, exam.timeZone)}
            </span>
          )}
        </div>

        <h2 id="competition-title" className={styles.enrolledTitle}>
          {exam?.title ?? 'The Mathematics Competition'}
        </h2>
        <p className={styles.enrolledBody}>{BODY[phase]}</p>

        <div className={styles.enrolledActions}>
          {exam && canStart && (
            <DashboardAction
              to={STUDENT_DESTINATIONS.examStart?.(exam.id) ?? null}
              icon={<ArrowRight aria-hidden="true" />}
              unavailableNote="The exam screen opens here soon."
              className={cn(styles.enrolledAction, styles.examAction)}
            >
              Start Official Examination
            </DashboardAction>
          )}
          {!practiceLimitReached && (
            <DashboardAction
              to={STUDENT_DESTINATIONS.practice}
              variant="amber"
              unavailableNote="Practice tests open here soon."
              className={styles.enrolledAction}
            >
              Start Practice
            </DashboardAction>
          )}
        </div>

        <dl className={styles.enrolledTiles}>
          <div className={styles.enrolledTile}>
            <dt>Student</dt>
            <dd>{displayName ?? '–'}</dd>
          </div>
          <div className={styles.enrolledTile}>
            <dt>Entry status</dt>
            <dd>
              <Check aria-hidden="true" /> Registered
            </dd>
          </div>
          <div className={styles.enrolledTile}>
            <dt>Current rank</dt>
            <dd>
              {leaderboard ? (
                <>
                  #{leaderboard.rank}
                  {leaderboard.totalParticipants !== null && (
                    <small> of {leaderboard.totalParticipants}</small>
                  )}
                </>
              ) : (
                '–'
              )}
            </dd>
          </div>
          <div className={styles.enrolledTile}>
            <dt>Latest score</dt>
            <dd>
              {latestResult?.percentage != null ? `${latestResult.percentage.toFixed(1)}%` : '–'}
            </dd>
          </div>
        </dl>

        <div className={styles.enrolledNotes} role="status">
          {exam?.windowStatus === 'NOT_OPEN' && (
            <p>
              {opensIn !== null && opensIn > 0
                ? `Opens in ${formatCountdown(opensIn)} · ${formatDateTime(exam.startsAt, exam.timeZone)}.`
                : 'Waiting for the exam window to open.'}{' '}
              Start Official Examination becomes available when the window opens.
            </p>
          )}
          {exam?.windowStatus === 'OPEN' && !windowClosedOnScreen && (
            <p>
              Official examination open until {formatDateTime(exam.endsAt, exam.timeZone)}
              {closesIn !== null ? ` · closes in ${formatCountdown(closesIn)}` : ''}.
              {exam.durationMinutes !== null &&
                ` Duration: ${String(exam.durationMinutes)} minutes.`}
            </p>
          )}
          {exam?.windowStatus === 'OPEN' && !exam.canStart && !windowClosedOnScreen && (
            <p>
              You cannot start this exam right now.{' '}
              {STUDENT_DESTINATIONS.examStart && (
                <Link to={STUDENT_DESTINATIONS.examStart(exam.id)} className={styles.enrolledLink}>
                  See why on the exam page
                </Link>
              )}
            </p>
          )}
          {phase === 'CLOSED' && <p>The exam window has closed.</p>}
          {practice && (
            <p>
              {practiceLimitReached
                ? 'You have reached today’s practice limit.'
                : `${String(practice.remainingToday)} practice tests remaining today.`}
            </p>
          )}
          {latestResult?.status === 'PROVISIONAL' && (
            <p>Your latest score is provisional and may change when results are published.</p>
          )}
        </div>
      </section>
    </div>
  );
}
