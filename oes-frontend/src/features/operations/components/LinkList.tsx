import { ExternalLink } from 'lucide-react';

import { type SafeLink } from '../operations-model';

import styles from '../Operations.module.css';

/**
 * Links an alert or incident points to (dashboard, logs, traces, error issue, runbook). Only
 * absolute https links reach this component; they open in a new tab without a referrer.
 */
export function LinkList({ links }: { links: readonly SafeLink[] }) {
  if (links.length === 0) return <p className={styles.muted}>No links are attached.</p>;
  return (
    <ul className={styles.links} aria-label="Related links">
      {links.map((link) => (
        <li key={link.label}>
          <a href={link.href} target="_blank" rel="noopener noreferrer">
            {link.label} <ExternalLink aria-hidden="true" size={14} />
            <span className="srOnly"> (opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
