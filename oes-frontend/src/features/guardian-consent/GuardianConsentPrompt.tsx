import { Link } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { useOwnGuardianConsent } from '@/hooks/use-school-students-queries';

import { GUARDIAN_CONSENT_PATH } from './paths';

/** Shown on the student dashboard while a parent or guardian still has to give consent. */
export function GuardianConsentPrompt() {
  const consent = useOwnGuardianConsent();
  if (consent.data?.status !== 'PENDING') return null;
  return (
    <Alert status="warning" title="A parent or guardian needs to give consent">
      Your school registered you. Before you take exams, a parent or guardian must agree to the
      terms. <Link to={GUARDIAN_CONSENT_PATH}>Give consent now</Link>
    </Alert>
  );
}
