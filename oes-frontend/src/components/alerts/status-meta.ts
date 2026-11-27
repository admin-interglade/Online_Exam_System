import { CircleCheck, CircleX, Info, type LucideIcon, TriangleAlert } from 'lucide-react';

import { type Status } from '@/types/ui';

interface StatusMeta {
  icon: LucideIcon;
  /** Visually hidden prefix so status is never conveyed by color or icon alone. */
  label: string;
}

/** Icon and accessible label per status, shared by Alert and Toast. */
export const STATUS_META: Record<Status, StatusMeta> = {
  success: { icon: CircleCheck, label: 'Success:' },
  error: { icon: CircleX, label: 'Error:' },
  warning: { icon: TriangleAlert, label: 'Warning:' },
  info: { icon: Info, label: 'Info:' },
};
