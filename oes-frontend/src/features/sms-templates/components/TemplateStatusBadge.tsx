import { CheckCircle2, CircleSlash, PencilLine } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type SmsTemplateStatus } from '@/types/messaging';

import { STATUS_LABEL } from '../template-labels';

/** Same label, colour and icon everywhere; never colour alone. */
export function TemplateStatusBadge({ status }: { status: SmsTemplateStatus }) {
  if (status === 'ACTIVE') {
    return (
      <Badge tone="success" icon={<CheckCircle2 />}>
        {STATUS_LABEL.ACTIVE}
      </Badge>
    );
  }
  if (status === 'DRAFT') {
    return (
      <Badge tone="info" icon={<PencilLine />}>
        {STATUS_LABEL.DRAFT}
      </Badge>
    );
  }
  return (
    <Badge tone="neutral" icon={<CircleSlash />}>
      {STATUS_LABEL.INACTIVE}
    </Badge>
  );
}
