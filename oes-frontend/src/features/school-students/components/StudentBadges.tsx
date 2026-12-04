import { Ban, CheckCircle2, Clock, GitMerge, MailWarning, ShieldCheck } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import {
  type ActivationStatus,
  type ConsentStatus,
  type SchoolStudentStatus,
} from '@/types/school-students';

import { ACTIVATION_LABELS, CONSENT_LABELS, STATUS_LABELS } from '../labels';

const STATUS_TONES = {
  ACTIVE: 'success',
  PENDING_PAYMENT: 'warning',
  DEACTIVATED: 'neutral',
  MERGED: 'info',
} as const;

const STATUS_ICONS = {
  ACTIVE: <CheckCircle2 />,
  PENDING_PAYMENT: <Clock />,
  DEACTIVATED: <Ban />,
  MERGED: <GitMerge />,
} as const;

/** Same label, colour and icon everywhere; never colour alone. */
export function StudentStatusBadge({ status }: { status: SchoolStudentStatus }) {
  return (
    <Badge tone={STATUS_TONES[status]} icon={STATUS_ICONS[status]}>
      {STATUS_LABELS[status]}
    </Badge>
  );
}

const ACTIVATION_TONES = { PENDING: 'info', EXPIRED: 'warning', COMPLETED: 'success' } as const;
const ACTIVATION_ICONS = {
  PENDING: <Clock />,
  EXPIRED: <MailWarning />,
  COMPLETED: <CheckCircle2 />,
} as const;

export function ActivationBadge({ status }: { status: ActivationStatus }) {
  return (
    <Badge tone={ACTIVATION_TONES[status]} icon={ACTIVATION_ICONS[status]}>
      {ACTIVATION_LABELS[status]}
    </Badge>
  );
}

const CONSENT_TONES = { PENDING: 'warning', GIVEN: 'success', NOT_REQUIRED: 'neutral' } as const;

export function ConsentBadge({ status }: { status: ConsentStatus | null }) {
  if (status === null) return <span>—</span>;
  return (
    <Badge tone={CONSENT_TONES[status]} icon={status === 'GIVEN' ? <ShieldCheck /> : undefined}>
      {CONSENT_LABELS[status]}
    </Badge>
  );
}
