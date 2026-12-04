import { ArrowRight, Gamepad2, Hand, Sparkles, Star } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { FREE_QUIZ_ENTRY, ROUTES } from '@/app/routes/paths';
import heroArt from '@/assets/illustrations/hero-climber.png';
import { CtaLink } from '@/components/buttons/CtaLink';

import { HERO_CONTENT } from '../content/challenge-content';

import styles from './HeroSection.module.css';

/** Landing hero: headline, value proposition, Free quiz (primary) and Sign in CTAs, artwork. */
export function HeroSection() {
  const { questionCard, highScore } = HERO_CONTENT;

  return (
    <section aria-labelledby="hero-title" className={styles.hero}>
      <div className={styles.backdrop} aria-hidden="true">
        <span className={styles.glowViolet} />
        <span className={styles.glowAmber} />
      </div>
      <div className={styles.inner}>
        <div className={styles.copy}>
          <p className={styles.badge}>
            <span className={styles.badgeDot} aria-hidden="true" />
            <Sparkles aria-hidden="true" />
            {env.appName} • {HERO_CONTENT.badge}
          </p>
          <h1 id="hero-title" className={styles.headline}>
            {HERO_CONTENT.headlineLead.map((line) => (
              <span key={line} className={styles.line}>
                {line}
              </span>
            ))}
            <span className={styles.accent}>{HERO_CONTENT.headlineAccent}</span>
          </h1>
          <p className={styles.value}>{HERO_CONTENT.valueProposition}</p>
          <div className={styles.ctas}>
            <CtaLink
              to={FREE_QUIZ_ENTRY}
              variant="amber"
              leadingIcon={<Gamepad2 />}
              trailingIcon={<ArrowRight />}
            >
              Start Free Quiz
            </CtaLink>
            <CtaLink to={ROUTES.LOGIN} variant="secondary" leadingIcon={<Hand />}>
              Student Sign In
            </CtaLink>
          </div>
        </div>

        <div className={styles.visual} aria-hidden="true">
          <img className={styles.art} src={heroArt} alt="" width={911} height={738} />
          <div className={styles.questionCard}>
            <div className={styles.questionMeta}>
              <span className={styles.round}>{questionCard.round}</span>
              <span className={styles.xp}>
                <Star /> {questionCard.xp}
              </span>
            </div>
            <span className={styles.progress} />
            <span className={styles.question}>{questionCard.question}</span>
          </div>
          <div className={styles.scoreCard}>
            <span className={styles.scoreIcon}>
              <Star />
            </span>
            <span className={styles.scoreText}>
              <span className={styles.scoreLabel}>{highScore.label}</span>
              <span className={styles.scoreValue}>
                {highScore.value} <small>{highScore.unit}</small>
              </span>
            </span>
          </div>
          <span className={styles.glyphPi}>π</span>
          <span className={styles.glyphStar}>★</span>
        </div>
      </div>
    </section>
  );
}
