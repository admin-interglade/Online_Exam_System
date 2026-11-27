import { Link } from 'react-router';
import { Mail } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { ROUTES } from '@/app/routes/paths';
import { BrandMark } from '@/layouts/shared/BrandMark';

import { PUBLIC_FOOTER_GROUPS } from './public-navigation';

import styles from './PublicFooter.module.css';

/** Public footer with program, help, contact and legal links. */
export function PublicFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
        <div className={styles.brand}>
          <BrandMark to={ROUTES.HOME} />
          <p className={styles.tagline}>
            A three-level examination program that helps school students practise, compete and prove
            what they know.
          </p>
          {env.contactEmail && (
            <a className={styles.email} href={`mailto:${env.contactEmail}`}>
              <Mail aria-hidden="true" />
              {env.contactEmail}
            </a>
          )}
        </div>
        {PUBLIC_FOOTER_GROUPS.map((group) => (
          <nav key={group.title} aria-label={group.title} className={styles.group}>
            <h2 className={styles.groupTitle}>{group.title}</h2>
            <ul className={styles.list}>
              {group.links.map((link) => (
                <li key={link.to}>
                  <Link to={link.to} className={styles.link}>
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className={styles.legal}>
        © {year} {env.appName}. All rights reserved.
      </div>
    </footer>
  );
}
