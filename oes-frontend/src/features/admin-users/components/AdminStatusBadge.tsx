import { Ban, CheckCircle2, MailQuestion } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type AdminStatus } from '@/types/admin-users';

import { STATUS_LABEL } from '../account-labels';

/** Same label, colour and icon everywhere; never colour alone. */
export function AdminStatusBadge({ status }: { status: AdminStatus }) {
  if (status === 'ACTIVE') {
    return (
      <Badge tone="success" icon={<CheckCircle2 />}>
        {STATUS_LABEL.ACTIVE}
      </Badge>
    );
  }
  if (status === 'INVITATION_PENDING') {
    return (
      <Badge tone="info" icon={<MailQuestion />}>
        {STATUS_LABEL.INVITATION_PENDING}
      </Badge>
    );
  }
  return (
    <Badge tone="neutral" icon={<Ban />}>
      {STATUS_LABEL.INACTIVE}
    </Badge>
  );
}
