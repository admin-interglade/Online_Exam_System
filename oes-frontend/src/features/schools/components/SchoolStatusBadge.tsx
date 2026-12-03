import { Ban, CheckCircle2 } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type SchoolStatus } from '@/types/schools';

const SCHOOL_STATUS_LABELS: Readonly<Record<SchoolStatus, string>> = {
  ACTIVE: 'Active',
  DEACTIVATED: 'Deactivated',
};

/** The same label, colour and icon for a school's status everywhere (never colour alone). */
export function SchoolStatusBadge({ status }: { status: SchoolStatus }) {
  return status === 'ACTIVE' ? (
    <Badge tone="success" icon={<CheckCircle2 />}>
      {SCHOOL_STATUS_LABELS.ACTIVE}
    </Badge>
  ) : (
    <Badge tone="neutral" icon={<Ban />}>
      {SCHOOL_STATUS_LABELS.DEACTIVATED}
    </Badge>
  );
}
