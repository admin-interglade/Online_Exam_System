import { AlertTriangle, CheckCircle2, Circle, Clock, XCircle } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type Coded } from '@/types/payment-reconciliation';
import { type Tone } from '@/types/ui';

import { type CodeText, codeText } from '../reconciliation-model';

const TONE_ICONS: Readonly<Record<Tone, typeof Circle>> = {
  success: CheckCircle2,
  error: XCircle,
  warning: AlertTriangle,
  info: Clock,
  neutral: Circle,
  primary: Circle,
};

export interface CodeBadgeProps<T extends string> {
  value: Coded<T> | null;
  table: Readonly<Record<T, CodeText>>;
  /** Read before the label by screen readers, e.g. "Run status". */
  srPrefix?: string;
}

/** A backend status as text plus icon (never color alone). Missing → "Not available". */
export function CodeBadge<T extends string>({ value, table, srPrefix }: CodeBadgeProps<T>) {
  if (!value) return <span>Not available</span>;
  const text = codeText(value, table);
  const Icon = TONE_ICONS[text.tone];
  return (
    <Badge tone={text.tone} icon={<Icon aria-hidden="true" />}>
      {srPrefix && <span className="srOnly">{srPrefix}: </span>}
      {text.label}
    </Badge>
  );
}
