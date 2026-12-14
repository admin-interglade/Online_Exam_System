import { Badge } from '@/components/common/Badge';
import { type CampaignStatus } from '@/types/engagement';

import { STATUS_STYLE } from '../engagement-labels';

/** The status as text with a tone, so it is never conveyed by color alone. */
export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  const { label, tone } = STATUS_STYLE[status];
  return (
    <Badge tone={tone} dot>
      {label}
    </Badge>
  );
}
