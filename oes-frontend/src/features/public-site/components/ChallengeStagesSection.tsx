import { Medal } from 'lucide-react';

import { Reveal } from '@/components/common/Reveal';
import { cn } from '@/utils/class-names';

import { ADMIN_NOTES, CHALLENGE_STAGES, type StageTone } from '../content/challenge-content';

import styles from './LandingSections.module.css';

const TONE: Record<StageTone, string | undefined> = {
  green: styles.toneGreen,
  blue: styles.toneBlue,
  violet: styles.toneViolet,
  gold: styles.toneGold,
};

/** "Your Mathematics Challenge Starts Here": the rounds as a numbered path of cards. */
export function ChallengeStagesSection() {
  return (
    <section id="stages" aria-labelledby="stages-title" className={styles.section}>
      <div className={styles.container}>
        <Reveal className={styles.heading}>
          <h2 id="stages-title" className={styles.title}>
            Your Mathematics Challenge Starts Here
          </h2>
          <p className={styles.subtitle}>
            Every stage takes you one step closer to the final challenge.
          </p>
        </Reveal>
        <ol className={styles.stages}>
          {CHALLENGE_STAGES.map((stage, index) => {
            const Icon = stage.icon;
            return (
              <li key={stage.id} className={cn(styles.stage, TONE[stage.tone])}>
                <Reveal order={index} className={styles.stageInner}>
                  <span className={styles.stageDot} aria-hidden="true">
                    {stage.marker || <Medal />}
                  </span>
                  <article className={styles.stageCard}>
                    <div className={styles.stageTop}>
                      <p className={styles.stageEyebrow}>{stage.eyebrow}</p>
                      <Icon aria-hidden="true" className={styles.stageIcon} />
                    </div>
                    <h3 className={styles.cardTitle}>{stage.title}</h3>
                    <p className={styles.cardBody}>{stage.body}</p>
                    <div className={styles.stageFooter}>
                      <span className={styles.stageFocus}>{stage.focus}</span>
                      <span className={styles.stageTag}>{stage.tag}</span>
                    </div>
                  </article>
                </Reveal>
              </li>
            );
          })}
        </ol>
        <p className={styles.note}>{ADMIN_NOTES.stages}</p>
      </div>
    </section>
  );
}
