import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  useChangePassword,
  useStudentProfile,
  useUpdateStudentProfile,
} from '@/hooks/use-student-profile';

import { ChangePasswordForm } from '../components/ChangePasswordForm';
import { ContactAddressForm } from '../components/ContactAddressForm';
import { PersonalInfoSection } from '../components/PersonalInfoSection';
import { ProfilePhotoSection } from '../components/ProfilePhotoSection';

import styles from '../StudentProfile.module.css';

/**
 * Student profile (R8, R9, R5). Locked registration details are read-only; contact details,
 * address, photo and password can be changed. Everything shown comes from the backend.
 */
export function StudentProfilePage() {
  const profile = useStudentProfile();
  const update = useUpdateStudentProfile();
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
        <ProfilePhotoSection profile={data} onSave={update.mutateAsync} />
        <PersonalInfoSection personal={data.personal} />
        <ContactAddressForm profile={data} onSave={update.mutateAsync} />
        <ChangePasswordForm policy={data.policy.password} onChange={changePassword.mutateAsync} />
      </div>
    </>
  );
}
