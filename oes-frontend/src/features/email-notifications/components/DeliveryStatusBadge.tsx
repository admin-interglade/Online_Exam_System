import {
  Ban,
  CheckCheck,
  CircleAlert,
  Clock,
  Loader,
  type LucideIcon,
  MailWarning,
  Send,
} from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type DeliveryStatus } from '@/types/email';
import { type Tone } from '@/types/ui';

import { STATUS_LABEL } from '../notification-labels';

const STYLE: Readonly<Record<DeliveryStatus, { tone: Tone; icon: LucideIcon }>> = {
  QUEUED: { tone: 'neutral', icon: Clock },
  PROCESSING: { tone: 'info', icon: Loader },
  SENT: { tone: 'primary', icon: Send },
  DELIVERED: { tone: 'success', icon: CheckCheck },
  BOUNCED: { tone: 'warning', icon: MailWarning },
  FAILED: { tone: 'error', icon: CircleAlert },
  CANCELLED: { tone: 'neutral', icon: Ban },
};

/** Same label, colour and icon for a delivery status everywhere; never colour alone. */
export function DeliveryStatusBadge({ status }: { status: DeliveryStatus }) {
  const { tone, icon: Icon } = STYLE[status];
  return (
    <Badge tone={tone} icon={<Icon />}>
      {STATUS_LABEL[status]}
    </Badge>
  );
}
