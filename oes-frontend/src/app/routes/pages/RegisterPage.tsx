import { Link } from 'react-router';

import { ROUTES } from '@/app/routes/paths';

import styles from './PlaceholderPage.module.css';

/**
 * Registration PLACEHOLDER. Student self-registration is delivered by its own ticket (OES-33)
 * once the backend contract is confirmed; this route exists so the landing page CTAs resolve.
 */
export function RegisterPage() {
  return (
    <div className={styles.stack}>
      <h1 className={styles.title}>Register</h1>
      <p className={styles.muted}>
        Student registration will open here once the registration flow is available.
      </p>
      <p className={styles.muted}>
        Already registered? <Link to={ROUTES.LOGIN}>Log in</Link>
      </p>
    </div>
  );
}
