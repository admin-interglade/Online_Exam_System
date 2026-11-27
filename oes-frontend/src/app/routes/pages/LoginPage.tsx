import { useLocation } from 'react-router';

import { SESSION_EXPIRED_MESSAGE } from '@/app/providers/app-services';
import { type LoginRedirectState } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';

import { DevSessionPreview } from './DevSessionPreview';

import styles from './PlaceholderPage.module.css';

/**
 * Login PLACEHOLDER. The sign-in flow is out of scope until the backend confirms the
 * authentication contract; this page only demonstrates AuthLayout and guard redirects.
 */
export function LoginPage() {
  const state = useLocation().state as LoginRedirectState | null;

  return (
    <div className={styles.stack}>
      <h1 className={styles.title}>Sign in</h1>
      {state?.reason === 'expired' && <Alert status="warning">{SESSION_EXPIRED_MESSAGE}</Alert>}
      <p className={styles.muted}>
        The sign-in form will be implemented once the authentication contract is confirmed by the
        backend team.
      </p>
      {/* Direct import.meta.env check so the preview is dead-code-eliminated from production. */}
      {import.meta.env.DEV && <DevSessionPreview />}
    </div>
  );
}
