import { AlertTriangle, CheckCircle2, Circle, Clock, XCircle } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type Coded } from '@/types/admin-payments';
import { type Tone } from '@/types/ui';

import { type CodeText, codeText } from '../payment-management-model';

const TONE_ICONS: Readonly<Record<Tone, typeof Circle>> = {
  success: CheckCircle2,
  error: XCircle,
  warning: AlertTriangle,
  info: Clock,
  neutral: Circle,
  primary: Circle,
};

/** A backend status as text plus icon (never color alone). */
export function StatusBadge<T extends string>({
  value,
  table,
}: {
  value: Coded<T> | null;
  table: Readonly<Record<T, CodeText>>;
}) {
  if (!value) return <span>Not available</span>;
  const text = codeText(value, table);
  const Icon = TONE_ICONS[text.tone];
  return (
    <Badge tone={text.tone} icon={<Icon aria-hidden="true" />}>
      {text.label}
    </Badge>
  );
}
