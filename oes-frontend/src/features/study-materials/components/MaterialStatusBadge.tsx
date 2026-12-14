import { Badge } from '@/components/common/Badge';
import { STATUS_LABEL } from '@/constants/study-materials';
import { type MaterialStatus } from '@/types/study-materials';

import { STATUS_TONE } from '../material-labels';

/** Status as text plus tone, never colour alone. */
export function MaterialStatusBadge({ status }: { status: MaterialStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]} dot>
      {STATUS_LABEL[status]}
    </Badge>
  );
}
