import { Ban, CheckCircle2 } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type SchoolAdminStatus } from '@/types/school-admins';

/** Same label, colour and icon everywhere; never colour alone. */
export function AccountStatusBadge({ status }: { status: SchoolAdminStatus }) {
  return status === 'ACTIVE' ? (
    <Badge tone="success" icon={<CheckCircle2 />}>
      Active
    </Badge>
  ) : (
    <Badge tone="neutral" icon={<Ban />}>
      Deactivated
    </Badge>
  );
}
