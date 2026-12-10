import { useEffect } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Clock, CreditCard, Play, Receipt } from 'lucide-react';

import { useSecondsLeft } from '@/hooks/use-seconds-left';
import { type StudentDashboard } from '@/types/student-dashboard';
import { cn } from '@/utils/class-names';

import { SAMPLE_QUESTION } from '../content/dashboard-content';
import {
  competitionAction,
  formatCountdown,
  formatDateRange,
  formatDateTime,
  formatMoney,
  PAYMENT_LABELS,
  REGISTRATION_LABELS,
} from '../student-dashboard-model';
import { STUDENT_DESTINATIONS } from '../student-destinations';
import { DashboardAction } from '../widgets/DashboardAction';

import styles from '../StudentDashboard.module.css';

export interface CompetitionHeroProps {
  data: StudentDashboard;
  displayName: string | null;
  /** When the dashboard response arrived (ms): the base for the server's relative seconds. */
  receivedAt: number;
  /** Asks the backend for fresh state when a window opens or closes on screen. */
  onWindowChange: () => void;
}

type Phase = 'NONE' | 'NOT_OPEN' | 'OPEN' | 'CLOSED';

const PHASE_COPY: Record<Phase, { badge: string; title: string; emoji: string; body: string }> = {
  NONE: {
    badge: 'Coming soon',
    title: 'The Competition Opens Soon',
    emoji: '⏳',
    body: 'Your next official examination will appear here as soon as it is scheduled.',
  },
  NOT_OPEN: {
    badge: 'Upcoming',
    title: 'The Competition Opens Soon',
    emoji: '⏳',
    body: 'Get ready! Practise now so you are at your best when the window opens.',
  },
  OPEN: {
    badge: 'Live now',
    title: 'The Competition is Live!',
    emoji: '🔥',
    body: 'Your challenge has begun. Think fast, solve smart and climb the national leaderboard.',
  },
  CLOSED: {
    badge: 'Closed',
    title: 'This Round Has Closed',
    emoji: '🏁',
    body: 'The exam window has closed. Your result appears here once it is available.',
  },
};

/**
 * The competition banner (Figma hero): the upcoming exam window with its server-clock countdown,
 * the student's entry (registration and payment) status, rank and latest score, and the one
 * action that applies now: Enroll when not enrolled, Pay Now when enrolled with the fee due, Start Exam while the backend
 * says the window is open and the student eligible. Nothing here is decided on the client.
 */
export function CompetitionHero({
  data,
  displayName,
  receivedAt,
  onWindowChange,
}: CompetitionHeroProps) {
  const { upcomingExam: exam, registration, payment, leaderboard, latestResult } = data;

  const opensIn = useSecondsLeft(
    exam?.windowStatus === 'NOT_OPEN' ? exam.startsInSeconds : null,
    receivedAt,
  );
  const closesIn = useSecondsLeft(
    exam?.windowStatus === 'OPEN' ? exam.endsInSeconds : null,
    receivedAt,
  );

  useEffect(() => {
    if (opensIn === 0 || closesIn === 0) onWindowChange();
  }, [opensIn, closesIn, onWindowChange]);

  const windowClosedOnScreen = exam?.windowStatus === 'OPEN' && closesIn === 0;
  const phase: Phase = !exam ? 'NONE' : windowClosedOnScreen ? 'CLOSED' : exam.windowStatus;
  const copy = PHASE_COPY[phase];
  const canStart = Boolean(exam?.canStart) && !windowClosedOnScreen;
  // Enroll, Pay Now or Start Exam, from the exam registration and fee status (M15).
  const action = competitionAction(exam, payment, {
    canStart,
    windowActive: phase === 'NOT_OPEN' || phase === 'OPEN',
  });

  const reg = registration ? REGISTRATION_LABELS[registration.status] : null;
  const pay = payment ? PAYMENT_LABELS[payment.status] : null;
  const historyHref = STUDENT_DESTINATIONS.paymentHistory;

  return (
    <section className={styles.hero} aria-labelledby="competition-title">
      <span className={styles.heroDecoBar} aria-hidden="true" />
      <div className={styles.heroCopy}>
        <div className={styles.heroBadges}>
          <span className={cn(styles.liveBadge, phase === 'OPEN' && styles.liveBadgeOn)}>
            <span className={styles.liveDot} aria-hidden="true" />
            {copy.badge}
          </span>
          {exam && (
            <span className={styles.dateBadge}>
              {formatDateRange(exam.startsAt, exam.endsAt, exam.timeZone)}
            </span>
          )}
        </div>

        <h2 id="competition-title" className={styles.heroTitle}>
          {copy.title} <span aria-hidden="true">{copy.emoji}</span>
        </h2>
        {exam && <p className={styles.heroExamName}>{exam.title}</p>}
        <p className={styles.heroBody}>{copy.body}</p>

        <dl className={styles.heroTiles}>
          <div className={styles.heroTile}>
            <dt>Student</dt>
            <dd>{displayName ?? '–'}</dd>
          </div>
          <div className={styles.heroTile}>
            <dt>Entry status</dt>
            <dd title={reg?.description}>{reg?.label ?? '–'}</dd>
          </div>
          <div className={styles.heroTile}>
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
          <div className={styles.heroTile}>
            <dt>Latest score</dt>
            <dd>
              {latestResult?.percentage != null ? `${latestResult.percentage.toFixed(1)}%` : '–'}
            </dd>
          </div>
        </dl>

        {exam && action === 'ENROLL' && (
          <DashboardAction
            to={STUDENT_DESTINATIONS.enroll?.(exam.id) ?? null}
            variant="amber"
            icon={<ArrowRight aria-hidden="true" />}
            unavailableNote="Competition registration opens here soon."
            className={styles.heroAction}
          >
            Enroll for Examination
          </DashboardAction>
        )}
        {action === 'PAY_NOW' && (
          <DashboardAction
            to={STUDENT_DESTINATIONS.payment}
            variant="amber"
            icon={<CreditCard aria-hidden="true" />}
            unavailableNote="Online payment opens here soon."
            className={styles.heroAction}
          >
            Pay Now{payment?.amountDue ? ` · ${formatMoney(payment.amountDue)}` : ''}
          </DashboardAction>
        )}
        {exam && action === 'START_EXAM' && (
          <DashboardAction
            to={STUDENT_DESTINATIONS.examStart?.(exam.id) ?? null}
            variant="amber"
            icon={<Play aria-hidden="true" />}
            unavailableNote="The exam screen opens here soon."
            className={styles.heroAction}
          >
            Start Exam
          </DashboardAction>
        )}

        <div className={styles.heroNotes} role="status">
          {payment && pay && payment.status !== 'NOT_APPLICABLE' && (
            <p>
              Registration fee: <strong>{pay.label}</strong>
              {payment.amountDue && <> · {formatMoney(payment.amountDue)} due</>}. {pay.description}
            </p>
          )}
          {exam?.windowStatus === 'NOT_OPEN' && (
            <p>
              {opensIn !== null && opensIn > 0
                ? `Opens in ${formatCountdown(opensIn)} · ${formatDateTime(exam.startsAt, exam.timeZone)}.`
                : 'Waiting for the exam window to open.'}{' '}
              Start Exam becomes available when the window opens.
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
              You are not eligible to start this exam yet. Check your registration and payment
              status.
            </p>
          )}
          {exam?.registrationStatus === 'PENDING_PAYMENT' && (
            <p>You are enrolled in this exam. Your place is confirmed once the fee is paid.</p>
          )}
          {exam?.registrationStatus === 'CONFIRMED' && <p>Your place in this exam is confirmed.</p>}
          {phase === 'CLOSED' && <p>The exam window has closed.</p>}
          {latestResult?.status === 'PROVISIONAL' && (
            <p>Your latest score is provisional and may change when results are published.</p>
          )}
          {leaderboard?.scopeLabel && <p>Ranked within {leaderboard.scopeLabel}.</p>}
        </div>
        {historyHref && payment && payment.status !== 'NOT_APPLICABLE' && (
          <Link to={historyHref} className={styles.heroLink}>
            <Receipt aria-hidden="true" /> Payment history and receipts
          </Link>
        )}
      </div>

      <QuestionPreview />
    </section>
  );
}

/** Decorative sample question card (hidden from assistive technology and small screens). */
function QuestionPreview() {
  const q = SAMPLE_QUESTION;
  return (
    <div className={styles.questionCard} aria-hidden="true">
      <div className={styles.questionTop}>
        <span className={styles.questionLabel}>{q.label}</span>
        <span className={styles.questionTimer}>
          <Clock /> {q.timer}
        </span>
      </div>
      <div className={styles.questionMeta}>
        <span>{q.progress}</span>
        <span className={styles.questionBar}>
          <span style={{ width: `${String((q.answered / q.total) * 100)}%` }} />
        </span>
        <span className={styles.questionDifficulty}>{q.difficulty}</span>
      </div>
      <p className={styles.questionText}>{q.question}</p>
      <p className={styles.questionAnswer}>{q.answer}</p>
      <div className={styles.questionDots}>
        {Array.from({ length: q.total }, (_, index) => (
          <span
            key={index}
            className={cn(
              index < q.answered - 1 && styles.dotDone,
              index === q.answered - 1 && styles.dotCurrent,
            )}
          />
        ))}
      </div>
      <div className={styles.questionFoot}>
        <span>{q.footnoteLeft}</span>
        <span>{q.footnoteRight}</span>
      </div>
    </div>
  );
}
