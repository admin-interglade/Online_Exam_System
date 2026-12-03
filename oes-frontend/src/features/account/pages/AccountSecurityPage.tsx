import { PageHeader } from '@/components/common/PageHeader';
import { useChangePassword } from '@/hooks/use-password-recovery';
import { DEFAULT_RECOVERY_POLICY } from '@/services/auth/password-recovery-service';
import { useAppSelector } from '@/store/hooks';
import { selectSessionPolicy } from '@/store/slices/auth-slice';

import { ChangePasswordForm } from '../components/ChangePasswordForm';
import { SessionDetailsCard } from '../components/SessionDetailsCard';

import styles from '../Account.module.css';

/**
 * Account security (R5) for every signed-in role: change the password and see how this
 * session is protected. Requirements shown are the backend's password policy (12–128
 * characters); the backend checks the full policy on submit.
 */
export function AccountSecurityPage() {
  const changePassword = useChangePassword();
  const policy = useAppSelector(selectSessionPolicy);

  return (
    <>
      <PageHeader
        title="Account security"
        description="Change your password and review how this session is protected."
      />
      <div className={styles.layout}>
        <ChangePasswordForm
          policy={DEFAULT_RECOVERY_POLICY.password}
          onChange={changePassword.mutateAsync}
        />
        <SessionDetailsCard policy={policy} />
      </div>
    </>
  );
}
