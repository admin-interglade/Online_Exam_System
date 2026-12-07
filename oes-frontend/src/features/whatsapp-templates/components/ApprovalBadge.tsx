import { CheckCircle2, CircleSlash, Hourglass, type LucideIcon, PauseCircle } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type WhatsappApprovalStatus } from '@/types/messaging';
import { type Tone } from '@/types/ui';

import { APPROVAL_LABEL } from '../template-model';

const STYLE: Readonly<Record<WhatsappApprovalStatus, { tone: Tone; icon: LucideIcon }>> = {
  APPROVED: { tone: 'success', icon: CheckCircle2 },
  PENDING: { tone: 'info', icon: Hourglass },
  REJECTED: { tone: 'error', icon: CircleSlash },
  PAUSED: { tone: 'warning', icon: PauseCircle },
};

/** The approval status the provider reported. Display only: nothing here can change it. */
export function ApprovalBadge({ status }: { status: WhatsappApprovalStatus }) {
  const { tone, icon: Icon } = STYLE[status];
  return (
    <Badge tone={tone} icon={<Icon />}>
      {APPROVAL_LABEL[status]}
    </Badge>
  );
}
