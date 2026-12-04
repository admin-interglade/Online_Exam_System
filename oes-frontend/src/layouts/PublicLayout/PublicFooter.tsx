import { Link } from 'react-router';
import { Mail } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { ADMIN_NOTES } from '@/features/public-site/content/challenge-content';

import { PUBLIC_FOOTER_GROUPS } from './public-navigation';

import styles from './PublicFooter.module.css';

/** Slim public footer: program, help and legal links, then copyright and the admin note. */
export function PublicFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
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
        {env.contactEmail && (
          <a className={styles.email} href={`mailto:${env.contactEmail}`}>
            <Mail aria-hidden="true" />
            {env.contactEmail}
          </a>
        )}
      </div>
      <div className={styles.legal}>
        <span>
          © {year} {env.appName}
        </span>
        <span>{ADMIN_NOTES.footer}</span>
      </div>
    </footer>
  );
}
