import { useCallback, useState } from 'react';

import { endSession, refreshSession } from '@/app/providers/app-services';
import { useIdleTimeout } from '@/hooks/use-idle-timeout';
import { useLogout } from '@/hooks/use-logout';
import { authService } from '@/services/auth/auth-service';
import { useAppSelector } from '@/store/hooks';
import { selectSessionPolicy } from '@/store/slices/auth-slice';

import { SessionTimeoutDialog } from './SessionTimeoutDialog';

/**
 * Enforces the administrative idle-timeout policy in the UI (the backend enforces it for
 * real): warns before the timeout, lets the administrator continue once the server confirms
 * the session, and signs out when time runs out.
 */
export function SessionTimeoutGuard() {
  const policy = useAppSelector(selectSessionPolicy);
  const { logout } = useLogout();
  const [failed, setFailed] = useState(false);

  const onTimeout = useCallback((reason: 'idle' | 'expired') => {
    if (reason === 'idle') {
      // Revoke now rather than wait for the server's own idle expiry. Not awaited: the screen
      // is cleared at once, and the server ends an idle session even if this call fails.
      authService.logout().catch(() => undefined);
    }
    endSession(reason);
  }, []);

  const idle = useIdleTimeout(policy, { keepAlive: refreshSession, onTimeout });

  const onContinue = useCallback(() => {
    setFailed(false);
    idle.continueSession().catch(() => {
      setFailed(true);
    });
  }, [idle]);

  return (
    <SessionTimeoutDialog
      open={idle.warning}
      remainingMs={idle.remainingMs}
      continuing={idle.continuing}
      failed={failed}
      onContinue={onContinue}
      onSignOut={() => void logout()}
    />
  );
}
