import { Badge } from '@/components/common/Badge';
import { type Tone } from '@/types/ui';

/** A status with its words (never color alone). The label and tone come from the page model. */
export function ExamStatusBadge({ view }: { view: { label: string; tone: Tone } }) {
  return (
    <Badge tone={view.tone} size="sm" dot>
      {view.label}
    </Badge>
  );
}
