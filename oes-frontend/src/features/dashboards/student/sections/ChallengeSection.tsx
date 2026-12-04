import { cn } from '@/utils/class-names';

import { CHALLENGE_NUMBERS, type ChallengeTone, EXAM_FORMAT } from '../content/dashboard-content';

import styles from '../StudentDashboard.module.css';

const NUMBER_TONE: Record<ChallengeTone, string | undefined> = {
  violet: styles.numberViolet,
  indigo: styles.numberIndigo,
  teal: styles.numberTeal,
  orange: styles.numberOrange,
};

const SAMPLE_TONE = {
  done: styles.sampleDone,
  active: styles.sampleActive,
  next: styles.sampleNext,
} as const;

/** "Know Your Challenge": the exam's numbers and its strict one-question-at-a-time format. */
export function ChallengeSection() {
  return (
    <section className={styles.section} aria-labelledby="challenge-title">
      <h2 id="challenge-title" className={styles.sectionTitle}>
        Know Your Challenge <span aria-hidden="true">⚡</span>
      </h2>
      <p className={styles.sectionSubtitle}>
        Pure mental arithmetic. One clock, typed answers, progressive difficulty.
      </p>

      <dl className={styles.numbers}>
        {CHALLENGE_NUMBERS.map((item) => (
          <div key={item.id} className={cn(styles.number, NUMBER_TONE[item.tone])}>
            <dt className={styles.numberEyebrow}>{item.eyebrow}</dt>
            <dd className={styles.numberValue}>
              {item.value}
              {item.unit}
            </dd>
            <dd className={styles.numberLabel}>{item.label}</dd>
            <dd className={styles.numberHint}>{item.hint}</dd>
          </div>
        ))}
      </dl>

      <div className={styles.format}>
        <div className={styles.formatCopy}>
          <p className={styles.formatEyebrow}>{EXAM_FORMAT.eyebrow}</p>
          <h3 className={styles.formatTitle}>{EXAM_FORMAT.title}</h3>
          <p className={styles.formatBody}>{EXAM_FORMAT.body}</p>
          <ul className={styles.formatRules}>
            {EXAM_FORMAT.rules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </div>
        <ol className={styles.samples} aria-label="Example of the exam flow">
          {EXAM_FORMAT.sample.map((row) => (
            <li key={row.id} className={cn(styles.sample, SAMPLE_TONE[row.tone])}>
              <span className={styles.sampleLabel}>{row.label}</span>
              <span className={styles.sampleQuestion}>{row.question}</span>
              <span className={styles.sampleState}>{row.state}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
