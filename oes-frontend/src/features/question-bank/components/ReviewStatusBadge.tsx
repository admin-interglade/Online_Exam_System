import { Badge } from '@/components/common/Badge';
import { type ReviewStatus } from '@/types/question-bank';

import { STATUS_LABEL, STATUS_TONE } from '../labels';

export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]} dot>
      {STATUS_LABEL[status]}
    </Badge>
  );
}
