import { type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, Clock, MailCheck, TimerOff } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type InvitationStatus } from '@/types/schools';
import { type Tone } from '@/types/ui';

const META: Readonly<Record<InvitationStatus, { label: string; tone: Tone; icon: ReactNode }>> = {
  PENDING: { label: 'Invitation not sent yet', tone: 'neutral', icon: <Clock /> },
  SENT: { label: 'Invitation sent', tone: 'info', icon: <MailCheck /> },
  FAILED: { label: 'Invitation failed', tone: 'error', icon: <CircleAlert /> },
  EXPIRED: { label: 'Invitation expired', tone: 'warning', icon: <TimerOff /> },
  ACCEPTED: { label: 'Invitation accepted', tone: 'success', icon: <CheckCircle2 /> },
};

export function InvitationStatusBadge({ status }: { status: InvitationStatus }) {
  const { label, tone, icon } = META[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
