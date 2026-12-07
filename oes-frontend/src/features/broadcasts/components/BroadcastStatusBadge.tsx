import { Ban, CalendarClock, CheckCheck, CircleAlert, Loader, type LucideIcon } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type BroadcastStatus } from '@/types/broadcasts';
import { type Tone } from '@/types/ui';

import { STATUS_LABEL } from '../broadcast-labels';

const STYLE: Readonly<Record<BroadcastStatus, { tone: Tone; icon: LucideIcon }>> = {
  SCHEDULED: { tone: 'info', icon: CalendarClock },
  PROCESSING: { tone: 'primary', icon: Loader },
  COMPLETED: { tone: 'success', icon: CheckCheck },
  CANCELLED: { tone: 'neutral', icon: Ban },
  FAILED: { tone: 'error', icon: CircleAlert },
};

/** Same label, colour and icon for a broadcast status everywhere; never colour alone. */
export function BroadcastStatusBadge({ status }: { status: BroadcastStatus }) {
  const { tone, icon: Icon } = STYLE[status];
  return (
    <Badge tone={tone} icon={<Icon />}>
      {STATUS_LABEL[status]}
    </Badge>
  );
}
