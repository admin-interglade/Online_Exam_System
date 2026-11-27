import { ArrowRight, Sparkles } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { CtaLink } from '@/components/buttons/CtaLink';

import { HERO_CONTENT } from '../content/landing-content';
import { JourneyVisual } from './JourneyVisual';

import styles from './HeroSection.module.css';

/** Landing hero: headline, value proposition, Register (primary) and Login (secondary) CTAs. */
export function HeroSection() {
  return (
    <section aria-labelledby="hero-title" className={styles.hero}>
      <div className={styles.backdrop} aria-hidden="true">
        <span className={styles.glowPrimary} />
        <span className={styles.glowAccent} />
        <span className={styles.grid} />
      </div>
      <div className={styles.inner}>
        <div className={styles.copy}>
          <p className={styles.eyebrow}>
            <Sparkles aria-hidden="true" />
            {HERO_CONTENT.eyebrow}
          </p>
          <h1 id="hero-title" className={styles.headline}>
            {HERO_CONTENT.headline}
          </h1>
          <p className={styles.value}>{HERO_CONTENT.valueProposition}</p>
          <div className={styles.ctas}>
            <CtaLink to={ROUTES.REGISTER} trailingIcon={<ArrowRight />}>
              Register now
            </CtaLink>
            <CtaLink to={ROUTES.LOGIN} variant="secondary">
              Log in
            </CtaLink>
          </div>
          <dl className={styles.stats}>
            {HERO_CONTENT.stats.map((stat) => (
              <div key={stat.label} className={styles.stat}>
                <dt className={styles.statLabel}>{stat.label}</dt>
                <dd className={styles.statValue}>{stat.value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <JourneyVisual />
      </div>
    </section>
  );
}
