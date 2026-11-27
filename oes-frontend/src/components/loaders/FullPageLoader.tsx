import { Spinner } from './Spinner';

import styles from './FullPageLoader.module.css';

export interface FullPageLoaderProps {
  /** Announced to assistive tech and shown under the spinner. */
  label?: string;
}

/** Centered loader for app bootstrap and lazy route chunks. */
export function FullPageLoader({ label = 'Loading' }: FullPageLoaderProps) {
  return (
    <div className={styles.container} role="status" aria-live="polite">
      <Spinner size="lg" label={null} />
      <span className={styles.label}>{label}</span>
    </div>
  );
}
