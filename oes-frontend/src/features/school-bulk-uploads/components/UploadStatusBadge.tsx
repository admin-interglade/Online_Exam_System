import { Badge } from '@/components/common/Badge';
import { type UploadStatus } from '@/types/school-bulk-uploads';

import { UPLOAD_STATUS_LABELS, UPLOAD_STATUS_TONES } from '../labels';

export function UploadStatusBadge({ status }: { status: UploadStatus }) {
  return (
    <Badge tone={UPLOAD_STATUS_TONES[status]} dot>
      {UPLOAD_STATUS_LABELS[status]}
    </Badge>
  );
}
