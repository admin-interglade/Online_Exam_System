import {
  CheckCheck,
  CircleAlert,
  CircleSlash,
  Clock,
  Eye,
  Hourglass,
  type LucideIcon,
  Mail,
  MailCheck,
  MailX,
  Send,
} from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type FallbackStatus, type MessageStatus } from '@/types/messaging';
import { type Tone } from '@/types/ui';

import { FALLBACK_LABEL, STATUS_LABEL } from '../notification-labels';

const STYLE: Readonly<Record<MessageStatus, { tone: Tone; icon: LucideIcon }>> = {
  QUEUED: { tone: 'neutral', icon: Clock },
  SENT: { tone: 'primary', icon: Send },
  DELIVERED: { tone: 'success', icon: CheckCheck },
  READ: { tone: 'success', icon: Eye },
  FAILED: { tone: 'error', icon: CircleAlert },
  EXPIRED: { tone: 'warning', icon: Hourglass },
  REJECTED: { tone: 'error', icon: CircleSlash },
};

/** Same label, colour and icon for a delivery status everywhere; never colour alone. */
export function MessageStatusBadge({ status }: { status: MessageStatus }) {
  const { tone, icon: Icon } = STYLE[status];
  return (
    <Badge tone={tone} icon={<Icon />}>
      {STATUS_LABEL[status]}
    </Badge>
  );
}

const FALLBACK_STYLE: Readonly<Record<FallbackStatus, { tone: Tone; icon: LucideIcon }>> = {
  NOT_REQUIRED: { tone: 'neutral', icon: Mail },
  QUEUED: { tone: 'info', icon: Clock },
  SENT: { tone: 'success', icon: MailCheck },
  FAILED: { tone: 'error', icon: MailX },
};

/** The email fallback of a message, as the backend reports it. */
export function FallbackBadge({ status }: { status: FallbackStatus }) {
  const { tone, icon: Icon } = FALLBACK_STYLE[status];
  return (
    <Badge tone={tone} icon={<Icon />}>
      {FALLBACK_LABEL[status]}
    </Badge>
  );
}
