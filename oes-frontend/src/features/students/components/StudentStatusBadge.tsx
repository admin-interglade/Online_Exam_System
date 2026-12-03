import { Ban, CheckCircle2, Clock, GitMerge } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type StudentStatus } from '@/types/students';

import { STATUS_LABELS } from '../labels';

const ICONS = {
  ACTIVE: <CheckCircle2 />,
  PENDING_PAYMENT: <Clock />,
  DEACTIVATED: <Ban />,
  MERGED: <GitMerge />,
} as const;

const TONES = {
  ACTIVE: 'success',
  PENDING_PAYMENT: 'warning',
  DEACTIVATED: 'neutral',
  MERGED: 'info',
} as const;

/** Same label, colour and icon everywhere; never colour alone. */
export function StudentStatusBadge({ status }: { status: StudentStatus }) {
  return (
    <Badge tone={TONES[status]} icon={ICONS[status]}>
      {STATUS_LABELS[status]}
    </Badge>
  );
}
