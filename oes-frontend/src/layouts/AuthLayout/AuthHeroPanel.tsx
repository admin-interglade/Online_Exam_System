import { Link } from 'react-router';
import { Divide } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { ROUTES } from '@/app/routes/paths';
import mascotArt from '@/assets/illustrations/auth-mascot.png';
import studentArt from '@/assets/illustrations/auth-student.png';

import { type AuthHeroCopy } from './auth-hero';

import styles from './AuthLayout.module.css';

export interface AuthHeroPanelProps {
  copy: AuthHeroCopy;
}

/** Left brand panel of the auth pages: logo, page headline and the illustration. */
export function AuthHeroPanel({ copy }: AuthHeroPanelProps) {
  return (
    <aside className={styles.panel}>
      <Link to={ROUTES.HOME} className={styles.brand}>
        <span className={styles.brandTile} aria-hidden="true">
          <Divide />
        </span>
        <span className={styles.brandText}>
          <span className={styles.brandName}>{env.appName}</span>
          <span className={styles.brandTagline}>Mathematics competition</span>
        </span>
      </Link>

      <div className={styles.heroCopy}>
        <p className={styles.heroTitle}>{copy.title}</p>
        <p className={styles.heroDescription}>{copy.description}</p>
      </div>

      <div className={styles.art} aria-hidden="true">
        <div className={styles.stage}>
          <img className={styles.student} src={studentArt} alt="" width={764} height={687} />
          <img className={styles.mascot} src={mascotArt} alt="" width={188} height={182} />
        </div>
      </div>
      <span className={styles.panelGlyph} aria-hidden="true">
        +
      </span>
    </aside>
  );
}
