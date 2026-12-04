import { Link } from 'react-router';
import { ArrowRight, Crown, Gamepad2, Rocket, Sparkles } from 'lucide-react';

import { FREE_QUIZ_ENTRY, ROUTES } from '@/app/routes/paths';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Reveal } from '@/components/common/Reveal';

import { FINAL_CTA } from '../content/challenge-content';

import styles from './LandingSections.module.css';

/** Closing call to action: play the free quiz, or sign in to continue. */
export function FinalCtaSection() {
  return (
    <section id="get-started" aria-labelledby="get-started-title" className={styles.section}>
      <Reveal className={styles.finalCta}>
        <p className={styles.finalBadge}>
          <Crown aria-hidden="true" /> {FINAL_CTA.badge}
        </p>
        <h2 id="get-started-title" className={styles.finalTitle}>
          {FINAL_CTA.title} <Rocket aria-hidden="true" className={styles.rocket} />
        </h2>
        <p className={styles.finalBody}>
          {FINAL_CTA.body.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </p>
        <CtaLink
          to={FREE_QUIZ_ENTRY}
          variant="amber"
          leadingIcon={<Gamepad2 />}
          trailingIcon={<ArrowRight />}
        >
          Play Free Quiz Now
        </CtaLink>
        <Link to={ROUTES.LOGIN} className={styles.finalSignIn}>
          <Sparkles aria-hidden="true" /> Think you can reach the final? Sign in to continue
          <ArrowRight aria-hidden="true" />
        </Link>
      </Reveal>
    </section>
  );
}
