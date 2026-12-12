import { Link } from 'react-router';
import { ArrowRight, X } from 'lucide-react';

import { FINAL_BANNER } from '../content/dashboard-content';

import styles from '../StudentDashboard.module.css';

export interface FinalBannerProps {
  /** The practice page; when absent the CTA jumps to the practice section on this page. */
  practiceTo?: string | null;
}

/** Closing banner. Its CTA leads to practice. */
export function FinalBanner({ practiceTo }: FinalBannerProps) {
  return (
    <section className={styles.finalBanner} aria-labelledby="final-banner-title">
      <X className={styles.finalDeco} aria-hidden="true" />
      <p className={styles.finalBadge}>{FINAL_BANNER.badge}</p>
      <h2 id="final-banner-title" className={styles.finalTitle}>
        {FINAL_BANNER.title.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </h2>
      <p className={styles.finalBody}>{FINAL_BANNER.body}</p>
      {practiceTo ? (
        <Link to={practiceTo} className={styles.finalCta}>
          {FINAL_BANNER.cta} <ArrowRight aria-hidden="true" />
        </Link>
      ) : (
        <a href="#practice" className={styles.finalCta}>
          {FINAL_BANNER.cta} <ArrowRight aria-hidden="true" />
        </a>
      )}
    </section>
  );
}
