import { CheckCircle2, CircleDashed, PencilLine } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type TemplateVersionStatus } from '@/types/exam-templates';

import { statusLabel } from '../template-labels';

/** A template version's status: always text with an icon, never colour alone. */
export function TemplateStatusBadge({ status }: { status: TemplateVersionStatus }) {
  if (status === 'PUBLISHED') {
    return (
      <Badge tone="success" icon={<CheckCircle2 />}>
        {statusLabel(status)}
      </Badge>
    );
  }
  if (status === 'DRAFT') {
    return (
      <Badge tone="info" icon={<PencilLine />}>
        {statusLabel(status)}
      </Badge>
    );
  }
  return (
    <Badge tone="neutral" icon={<CircleDashed />}>
      {statusLabel(status)}
    </Badge>
  );
}
