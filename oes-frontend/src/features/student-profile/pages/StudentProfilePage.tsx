import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import {
  useChangePassword,
  useStudentProfile,
  useUpdateStudentProfile,
} from '@/hooks/use-student-profile';

import { ChangePasswordForm } from '../components/ChangePasswordForm';
import { ChangeRequestsSection } from '../components/ChangeRequestsSection';
import { ContactAddressForm } from '../components/ContactAddressForm';
import { PersonalInfoSection } from '../components/PersonalInfoSection';
import { ProfilePhotoSection } from '../components/ProfilePhotoSection';

import styles from '../StudentProfile.module.css';

/**
 * Student profile (R8, R9, R5). Locked registration details are read-only (a correction can be
 * requested from an administrator); contact details, address, photo and password can be changed. Everything shown comes from the backend.
 */
export function StudentProfilePage() {
  const can = useAccess();
  const profile = useStudentProfile();
  const update = useUpdateStudentProfile();
  // Backend guard for R9: `student-profile:update`.
  const save = can({ allPermissions: ['student-profile:update'] }) ? update.mutateAsync : null;
  const changePassword = useChangePassword();

  const header = (
    <PageHeader
      title="My profile"
      description="View your registration details and keep your contact details up to date."
    />
  );

  if (profile.isPending) {
    return (
      <>
        {header}
        <div className={styles.layout} aria-busy="true" aria-label="Loading your profile">
          <Skeleton height="var(--size-dashboard-card-min)" />
          <Skeleton height="var(--size-dashboard-card-min)" />
          <Skeleton height="var(--size-dashboard-card-min)" />
        </div>
      </>
    );
  }

  if (profile.isError) {
    return (
      <>
        {header}
        <ErrorState
          title="We couldn't load your profile"
          message={profile.error.userMessage}
          onRetry={() => void profile.refetch()}
          retrying={profile.isFetching}
        />
      </>
    );
  }

  const data = profile.data;
  return (
    <>
      {header}
      <div className={styles.layout}>
        <ProfilePhotoSection profile={data} onSave={save} />
        <PersonalInfoSection personal={data.personal} />
        <ChangeRequestsSection />
        <ContactAddressForm profile={data} onSave={save} />
        <ChangePasswordForm policy={data.policy.password} onChange={changePassword.mutateAsync} />
      </div>
    </>
  );
}
