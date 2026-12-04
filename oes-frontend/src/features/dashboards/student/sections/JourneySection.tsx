import { Sparkles } from 'lucide-react';

import { cn } from '@/utils/class-names';

import { JOURNEY_STEPS, type JourneyTone } from '../content/dashboard-content';

import styles from '../StudentDashboard.module.css';

const STEP_TONE: Record<JourneyTone, string | undefined> = {
  blue: styles.journeyBlue,
  violet: styles.journeyViolet,
  amber: styles.journeyAmber,
};

/** "Your Journey to the Top": practise, register, compete. */
export function JourneySection() {
  return (
    <section className={styles.section} aria-labelledby="journey-title">
      <h2 id="journey-title" className={styles.sectionTitle}>
        Your Journey to the Top <span aria-hidden="true">🚀</span>
      </h2>
      <div className={styles.journeyHeading}>
        <p className={styles.journeyBadge}>
          <Sparkles aria-hidden="true" /> Simple 3-step journey
        </p>
        <h3 className={styles.journeyTitle}>How It Works</h3>
        <p className={styles.sectionSubtitle}>
          Three simple, transparent steps from everyday practice to certified math celebration.
        </p>
      </div>
      <ol className={styles.journey}>
        {JOURNEY_STEPS.map((step, index) => (
          <li key={step.id} className={cn(styles.journeyStep, STEP_TONE[step.tone])}>
            <span className={styles.journeyNumber} aria-hidden="true">
              {index + 1}
            </span>
            <h4 className={styles.journeyStepTitle}>
              <span className="srOnly">Step {index + 1}: </span>
              {step.title} <span aria-hidden="true">{step.emoji}</span>
            </h4>
            <p className={styles.journeyBody}>{step.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
