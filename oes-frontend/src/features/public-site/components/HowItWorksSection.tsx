import { Reveal } from '@/components/common/Reveal';
import { cn } from '@/utils/class-names';

import { HOW_IT_WORKS, type StepTone } from '../content/challenge-content';

import styles from './LandingSections.module.css';

const TONE: Record<StepTone, string | undefined> = {
  blue: styles.stepBlue,
  pink: styles.stepPink,
  amber: styles.stepAmber,
  violet: styles.stepViolet,
};

/** Four steps from first quiz to the podium. */
export function HowItWorksSection() {
  return (
    <section id="how-it-works" aria-labelledby="how-it-works-title" className={styles.section}>
      <div className={styles.container}>
        <h2 id="how-it-works-title" className={styles.titleLeft}>
          How it works
        </h2>
        <ol className={styles.steps}>
          {HOW_IT_WORKS.map((step, index) => {
            const Icon = step.icon;
            return (
              <li key={step.id} className={cn(styles.step, TONE[step.tone])}>
                <Reveal order={index} className={styles.stepInner}>
                  <span className={styles.stepIcon} aria-hidden="true">
                    <Icon />
                  </span>
                  <p className={styles.stepLabel}>{step.step}</p>
                  <h3 className={styles.cardTitle}>{step.title}</h3>
                  <p className={styles.cardBody}>{step.body}</p>
                </Reveal>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
